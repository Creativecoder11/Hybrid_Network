"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { connectDB } from "@/lib/db/connect";
import { Invoice } from "@/models/Invoice";
import { User } from "@/models/User";
import { Settings } from "@/models/Settings";
import { ActivityLog } from "@/models/ActivityLog";
import { CdrChargeRecord } from "@/models/CdrChargeRecord";
import { CustomerAccount } from "@/models/CustomerAccount";
import { getAuthorizedUser } from "@/lib/auth/dal";
import { generateInvoiceNumber } from "@/lib/utils/ids";
import { applySubtotalOverride, computeInvoiceLineItems, computeTax } from "@/lib/billing/calc";
import { buildBillingQuote } from "@/lib/billing/vesselBilling";
import { roundCurrency, toCents } from "@/lib/billing/money";
import { buildInvoicePdfData } from "@/lib/billing/invoiceData";
import { renderInvoicePdf } from "@/lib/pdf/render";
import { sendMail } from "@/lib/email/mailer";
import { getAccountNotificationEmails } from "@/lib/accounts/recipients";
import { invoiceEmailHtml, invoiceReminderEmailHtml } from "@/emails/templates";
import { formatCurrency, formatDate } from "@/lib/utils/format";
import { isPastDue } from "@/lib/utils/timezone";
import { createInvoiceSchema, markPaidSchema, resolveManualOverride, updateInvoiceSchema } from "@/lib/validations/invoice";
import type { ActionState } from "@/lib/actions/customers";
import type { BillingPreview } from "@/lib/types/billing";

function str(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
}

/** Creating a bill reuses the usage its preview just read, so the totals match. */
const CREATE_USAGE_MAX_AGE_MS = 30 * 60 * 1000;

/** Calculates a bill without creating it. Refreshes the vessels' usage from SLASH first. */
export async function previewInvoiceAction(input: {
  customerId: string;
  accountId: string;
  vesselId: string | null;
  periodMonth: string;
}): Promise<{ preview: BillingPreview } | { error: string }> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };
  if (!/^\d{4}(0[1-9]|1[0-2])$/.test(input.periodMonth)) return { error: "Choose a billing period." };

  await connectDB();
  const result = await buildBillingQuote({
    customerId: String(input.customerId),
    accountId: String(input.accountId),
    vesselId: input.vesselId ? String(input.vesselId) : null,
    periodMonth: input.periodMonth,
    syncMaxAgeMs: 0,
  });
  return "error" in result ? result : { preview: result.quote.preview };
}

export async function createInvoiceAction(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  const extraDescriptions = formData.getAll("extraDescription");
  const extraQuantities = formData.getAll("extraQuantity");
  const extraUnits = formData.getAll("extraUnit");
  const extraUnitPrices = formData.getAll("extraUnitPrice");
  const extraLineItems = extraDescriptions
    .map((desc, i) => ({
      description: String(desc ?? "").trim(),
      quantity: Number(extraQuantities[i]) || 0,
      unit: String(extraUnits[i] ?? "").trim(),
      unitPrice: Number(extraUnitPrices[i]) || 0,
    }))
    .filter((li) => li.description);

  const parsed = createInvoiceSchema.safeParse({
    customerId: str(formData, "customerId"),
    customerAccountId: str(formData, "customerAccountId") || null,
    vesselId: str(formData, "vesselId") || null,
    periodMonth: str(formData, "periodMonth"),
    dueDate: str(formData, "dueDate"),
    manualOverride: formData.get("manualOverride") === "on",
    overrideAmount: str(formData, "overrideAmount") || undefined,
    expectedSubtotal: str(formData, "expectedSubtotal") || undefined,
    allowDuplicate: formData.get("allowDuplicate") === "on",
    status: str(formData, "status") || undefined,
    extraLineItems,
    taxRate: str(formData, "taxRate") || undefined,
  });

  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the form and try again." };
  }

  await connectDB();

  const customer = await User.findOne({ _id: parsed.data.customerId, role: "CUSTOMER", customerProfile: null });
  if (!customer) return { error: "Customer not found." };

  // Every bill belongs to exactly one Customer Account. A customer with a
  // single account doesn't need to pick one.
  const accounts = await CustomerAccount.find({ customer: customer._id }).select("accountNumber").lean();
  const account = parsed.data.customerAccountId
    ? accounts.find((a) => a._id.toString() === parsed.data.customerAccountId)
    : accounts.length === 1
      ? accounts[0]
      : undefined;
  if (!account) {
    return { error: accounts.length === 0 ? "This customer has no Customer Account to bill." : "Choose which Customer Account to bill." };
  }

  const result = await buildBillingQuote({
    customerId: customer._id.toString(),
    accountId: account._id.toString(),
    vesselId: parsed.data.vesselId || null,
    periodMonth: parsed.data.periodMonth,
    syncMaxAgeMs: CREATE_USAGE_MAX_AGE_MS,
  });
  if ("error" in result) return { error: result.error };
  const { quote } = result;

  const billedBefore = quote.preview.vessels.filter((v) => v.alreadyBilledIn.length > 0);
  if (billedBefore.length > 0 && !parsed.data.allowDuplicate) {
    const list = billedBefore.map((v) => `${v.vesselName} (${v.alreadyBilledIn.join(", ")})`).join("; ");
    return { error: `Already billed for this period: ${list}. Tick “Bill again” to create another bill anyway.` };
  }

  const override = resolveManualOverride(parsed.data);
  const { lineItems, subtotal, calculatedSubtotal } = computeInvoiceLineItems({
    vessels: quote.vessels,
    extraLineItems: parsed.data.extraLineItems,
    override,
  });
  const expected = parsed.data.expectedSubtotal;
  if (override === null && expected !== undefined && toCents(expected) !== toCents(quote.preview.subtotal)) {
    return { error: "Usage or plan details changed since this was calculated. Recalculate and check the new total." };
  }

  const taxRate = parsed.data.taxRate ?? quote.taxRate;
  const { taxAmount, total } = computeTax(subtotal, taxRate);

  const initialStatus = parsed.data.status ?? "DRAFT";
  const invoiceNumber = await generateInvoiceNumber();

  const invoice = await Invoice.create({
    invoiceNumber,
    customer: customer._id,
    customerAccount: account._id,
    accountNumber: account.accountNumber,
    subscription: quote.subscriptionId,
    periodMonth: parsed.data.periodMonth,
    issueDate: new Date(),
    dueDate: new Date(parsed.data.dueDate),
    lineItems,
    subtotal,
    taxRate,
    taxLabel: quote.taxLabel,
    taxAmount,
    total,
    currency: quote.currency,
    status: initialStatus,
    paidDate: initialStatus === "PAID" ? new Date() : null,
    paymentMethod: initialStatus === "PAID" ? "Manual Entry" : "",
    createdBy: admin.id,
  });

  // Automatically email the invoice PDF to the customer
  try {
    const pdfData = await buildInvoicePdfData(invoice._id.toString());
    if (pdfData) {
      const pdfBuffer = await renderInvoicePdf(pdfData);
      const portalUrl = `${process.env.CUSTOMER_PORTAL_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/portal/bills/${invoice._id.toString()}`;

      const recipients = await getAccountNotificationEmails(customer._id, account._id);
      const to = recipients.length > 0 ? recipients : [customer.email];

      const mail = await sendMail({
        to,
        subject: `Invoice ${invoice.invoiceNumber} from Hybrid Networks`,
        html: invoiceEmailHtml({
          name: customer.name,
          invoiceNumber: invoice.invoiceNumber,
          amount: formatCurrency(invoice.total, invoice.currency),
          dueDate: formatDate(invoice.dueDate),
          portalUrl,
        }),
        attachments: [{ filename: `${invoice.invoiceNumber}.pdf`, content: pdfBuffer }],
      });

      invoice.sentAt = new Date();
      invoice.pdfGeneratedAt = new Date();
      if (invoice.status === "DRAFT") {
        invoice.status = isPastDue(invoice.dueDate) ? "OVERDUE" : "DUE";
      }
      await invoice.save();

      await ActivityLog.create({
        actor: admin.id,
        targetCustomer: customer._id,
        targetAccount: account._id,
        action: "INVOICE_SENT",
        meta: { invoiceNumber: invoice.invoiceNumber, autoSentOnCreate: true, delivered: mail.delivered, recipients: to },
      });
    }
  } catch (err) {
    console.error("[invoices] Auto email send failed on create:", err);
  }

  await ActivityLog.create({
    actor: admin.id,
    targetCustomer: customer._id,
    targetAccount: account._id,
    action: "INVOICE_CREATED",
    meta: {
      invoiceNumber,
      periodMonth: parsed.data.periodMonth,
      total,
      accountNumber: account.accountNumber,
      vesselIds: quote.vessels.map((v) => v.vesselId).filter(Boolean),
      ...(override !== null ? { manualOverride: true, calculatedSubtotal } : {}),
    },
  });

  revalidatePath("/admin/billing");
  revalidatePath(`/admin/customers/${customer._id.toString()}`);
  redirect(`/admin/billing/${invoice._id.toString()}`);
}

export async function sendInvoiceAction(invoiceId: string): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  await connectDB();
  const invoice = await Invoice.findById(invoiceId);
  if (!invoice) return { error: "Invoice not found." };
  if (invoice.status === "PAID" || invoice.status === "CANCELLED") {
    return { error: `This invoice is already ${invoice.status.toLowerCase()}.` };
  }

  const customer = await User.findById(invoice.customer);
  if (!customer) return { error: "Customer not found." };

  const pdfData = await buildInvoicePdfData(invoiceId);
  if (!pdfData) return { error: "Could not build the invoice PDF." };

  const pdfBuffer = await renderInvoicePdf(pdfData);
  const portalUrl = `${process.env.CUSTOMER_PORTAL_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/portal/bills/${invoiceId}`;
  const recipients = await getAccountNotificationEmails(customer._id, invoice.customerAccount);
  const to = recipients.length > 0 ? recipients : [customer.email];

  await sendMail({
    to,
    subject: `Invoice ${invoice.invoiceNumber} from Hybrid Networks`,
    html: invoiceEmailHtml({
      name: customer.name,
      invoiceNumber: invoice.invoiceNumber,
      amount: formatCurrency(invoice.total, invoice.currency),
      dueDate: formatDate(invoice.dueDate),
      portalUrl,
    }),
    attachments: [{ filename: `${invoice.invoiceNumber}.pdf`, content: pdfBuffer }],
  });

  invoice.status = isPastDue(invoice.dueDate) ? "OVERDUE" : "DUE";
  invoice.sentAt = new Date();
  invoice.pdfGeneratedAt = new Date();
  await invoice.save();

  await ActivityLog.create({
    actor: admin.id,
    targetCustomer: customer._id,
    targetAccount: invoice.customerAccount ?? null,
    action: "INVOICE_SENT",
    meta: { invoiceNumber: invoice.invoiceNumber, recipients: to },
  });

  revalidatePath("/admin/billing");
  revalidatePath(`/admin/billing/${invoiceId}`);
  return {
    success:
      to.length === 1 ? `Invoice sent to ${to[0]}.` : `Invoice sent to ${to.length} recipients (${to.join(", ")}).`,
  };
}

export async function markPaidAction(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  const parsed = markPaidSchema.safeParse({
    invoiceId: str(formData, "invoiceId"),
    paymentMethod: str(formData, "paymentMethod"),
    paidDate: str(formData, "paidDate"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the form and try again." };
  }

  await connectDB();
  const invoice = await Invoice.findById(parsed.data.invoiceId);
  if (!invoice) return { error: "Invoice not found." };

  invoice.status = "PAID";
  invoice.paidDate = new Date(parsed.data.paidDate);
  invoice.paymentMethod = parsed.data.paymentMethod;
  await invoice.save();

  await ActivityLog.create({
    actor: admin.id,
    targetCustomer: invoice.customer,
    targetAccount: invoice.customerAccount ?? null,
    action: "INVOICE_PAID",
    meta: { invoiceNumber: invoice.invoiceNumber, paymentMethod: parsed.data.paymentMethod },
  });

  revalidatePath("/admin/billing");
  revalidatePath(`/admin/billing/${parsed.data.invoiceId}`);
  return { success: "Invoice marked as paid." };
}

export async function updateInvoiceAction(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  const parsed = updateInvoiceSchema.safeParse({
    invoiceId: str(formData, "invoiceId"),
    periodMonth: str(formData, "periodMonth"),
    dueDate: str(formData, "dueDate"),
    amount: str(formData, "amount"),
    status: str(formData, "status"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the form and try again." };
  }

  await connectDB();
  const invoice = await Invoice.findById(parsed.data.invoiceId);
  if (!invoice) return { error: "Invoice not found." };
  if (invoice.status === "PAID") {
    return { error: "A paid invoice can't be edited. Cancel it and create a new bill instead." };
  }

  const settings = await Settings.findOne({ key: "GLOBAL" });
  const taxRate = settings?.taxRate ?? invoice.taxRate ?? 0;
  const subtotal = parsed.data.amount;
  const { taxAmount, total } = computeTax(subtotal, taxRate);

  // Editing the due date or status must not touch the itemized charges. A new
  // amount keeps them too and books the difference as an adjustment.
  if (toCents(subtotal) !== toCents(invoice.subtotal)) {
    const stored = invoice.toObject().lineItems.map((li) => ({ ...li, planId: li.planId?.toString() ?? null }));
    invoice.set(
      "lineItems",
      stored.length > 0
        ? applySubtotalOverride(stored, subtotal)
        : [{ description: "Monthly Subscription", quantity: 1, unit: "month", unitPrice: subtotal, amount: subtotal }]
    );
  }
  invoice.subtotal = subtotal;
  invoice.taxRate = taxRate;
  invoice.taxAmount = taxAmount;
  invoice.total = total;
  invoice.periodMonth = parsed.data.periodMonth;
  invoice.dueDate = new Date(parsed.data.dueDate);

  // We already returned above when the invoice was PAID, so reaching here
  // means this is the transition INTO paid (not a no-op re-save of PAID).
  if (parsed.data.status === "PAID") {
    invoice.paidDate = new Date();
    if (!invoice.paymentMethod) invoice.paymentMethod = "Manual Entry";
  } else {
    invoice.paidDate = null;
  }
  invoice.status = parsed.data.status;

  await invoice.save();

  await ActivityLog.create({
    actor: admin.id,
    targetCustomer: invoice.customer,
    targetAccount: invoice.customerAccount ?? null,
    action: "INVOICE_UPDATED",
    meta: { invoiceNumber: invoice.invoiceNumber, total },
  });

  revalidatePath("/admin/billing");
  revalidatePath(`/admin/billing/${parsed.data.invoiceId}`);
  return { success: "Bill updated." };
}

export async function deleteInvoiceAction(invoiceId: string): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  await connectDB();
  const invoice = await Invoice.findById(invoiceId);
  if (!invoice) return { error: "Invoice not found." };

  invoice.deletedAt = new Date();
  await invoice.save();

  await ActivityLog.create({
    actor: admin.id,
    targetCustomer: invoice.customer,
    targetAccount: invoice.customerAccount ?? null,
    action: "INVOICE_DELETED",
    meta: { invoiceNumber: invoice.invoiceNumber },
  });

  revalidatePath("/admin/billing");
  return { success: "Bill moved to trash." };
}

export async function restoreInvoiceAction(invoiceId: string): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  await connectDB();
  const invoice = await Invoice.findOne({ _id: invoiceId, deletedAt: { $ne: null } });
  if (!invoice) return { error: "Invoice not found in trash." };

  invoice.deletedAt = null;
  await invoice.save();

  await ActivityLog.create({
    actor: admin.id,
    targetCustomer: invoice.customer,
    targetAccount: invoice.customerAccount ?? null,
    action: "INVOICE_RESTORED",
    meta: { invoiceNumber: invoice.invoiceNumber },
  });

  revalidatePath("/admin/billing");
  return { success: "Bill restored." };
}

export async function purgeInvoiceAction(invoiceId: string): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  await connectDB();
  const invoice = await Invoice.findOne({ _id: invoiceId, deletedAt: { $ne: null } });
  if (!invoice) return { error: "Invoice not found in trash." };

  await Invoice.deleteOne({ _id: invoiceId });

  await ActivityLog.create({
    actor: admin.id,
    targetCustomer: invoice.customer,
    targetAccount: invoice.customerAccount ?? null,
    action: "INVOICE_PURGED",
    meta: { invoiceNumber: invoice.invoiceNumber },
  });

  revalidatePath("/admin/billing");
  return { success: "Bill permanently deleted." };
}

export async function cancelInvoiceAction(invoiceId: string): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  await connectDB();
  const invoice = await Invoice.findById(invoiceId);
  if (!invoice) return { error: "Invoice not found." };
  if (invoice.status === "PAID") return { error: "A paid invoice can't be cancelled." };

  invoice.status = "CANCELLED";
  await invoice.save();

  await ActivityLog.create({
    actor: admin.id,
    targetCustomer: invoice.customer,
    targetAccount: invoice.customerAccount ?? null,
    action: "INVOICE_CANCELLED",
    meta: { invoiceNumber: invoice.invoiceNumber },
  });

  revalidatePath("/admin/billing");
  revalidatePath(`/admin/billing/${invoiceId}`);
  return { success: "Invoice cancelled." };
}

export async function bulkSendRemindersAction(invoiceIds: string[]): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  await connectDB();
  const invoices = await Invoice.find({
    _id: { $in: invoiceIds },
    status: { $in: ["DUE", "OVERDUE", "SENT"] },
  });

  let sent = 0;
  for (const invoice of invoices) {
    const customer = await User.findById(invoice.customer);
    if (!customer) continue;

    const portalUrl = `${process.env.CUSTOMER_PORTAL_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/portal/bills/${invoice._id.toString()}`;
    const recipients = await getAccountNotificationEmails(customer._id, invoice.customerAccount);
    const to = recipients.length > 0 ? recipients : [customer.email];
    await sendMail({
      to,
      subject: `Payment reminder: Invoice ${invoice.invoiceNumber}`,
      html: invoiceReminderEmailHtml({
        name: customer.name,
        invoiceNumber: invoice.invoiceNumber,
        amount: formatCurrency(invoice.total, invoice.currency),
        dueDate: formatDate(invoice.dueDate),
        portalUrl,
      }),
    });
    sent++;
  }

  await ActivityLog.create({
    actor: admin.id,
    action: "INVOICE_SENT",
    meta: { event: "BULK_REMINDER", count: sent },
  });

  revalidatePath("/admin/billing");
  return { success: `Sent ${sent} reminder${sent === 1 ? "" : "s"}.` };
}

export async function bulkMarkPaidAction(
  invoiceIds: string[],
  paymentMethod: string
): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };
  if (!paymentMethod) return { error: "Choose a payment method." };

  await connectDB();
  const result = await Invoice.updateMany(
    { _id: { $in: invoiceIds }, status: { $ne: "PAID" } },
    { $set: { status: "PAID", paidDate: new Date(), paymentMethod } }
  );

  await ActivityLog.create({
    actor: admin.id,
    action: "INVOICE_PAID",
    meta: { event: "BULK_MARK_PAID", count: result.modifiedCount },
  });

  revalidatePath("/admin/billing");
  return { success: `Marked ${result.modifiedCount} invoice${result.modifiedCount === 1 ? "" : "s"} as paid.` };
}

/**
 * Generates one invoice per customer from selected, priced CDR charge
 * records. Only MATCHED, not-yet-invoiced records are eligible; records with
 * no matched customer are skipped (assign a customer to them first). Each
 * line item keeps the wholesale/retail pricing snapshot for audit purposes.
 */
export async function generateInvoicesFromChargesAction(
  chargeRecordIds: string[],
  periodMonth: string,
  dueDate: string
): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  if (chargeRecordIds.length === 0) return { error: "Select at least one charge record." };
  if (!/^\d{6}$/.test(periodMonth)) return { error: "Invalid billing period." };
  if (!dueDate) return { error: "Due date is required." };

  await connectDB();

  const records = await CdrChargeRecord.find({
    _id: { $in: chargeRecordIds },
    status: "MATCHED",
    invoice: null,
  });
  if (records.length === 0) {
    return {
      error: "None of the selected records are eligible to invoice (already invoiced, unmatched, or invalid).",
    };
  }

  // One invoice per Customer Account (a customer with several accounts gets
  // one bill per account, never a mixed bill).
  const byAccount = new Map<string, typeof records>();
  let skippedNoCustomer = 0;
  for (const r of records) {
    if (!r.customer || !r.customerAccount) {
      skippedNoCustomer++;
      continue;
    }
    const key = r.customerAccount.toString();
    const list = byAccount.get(key) ?? [];
    list.push(r);
    byAccount.set(key, list);
  }
  if (byAccount.size === 0) {
    return { error: "None of the selected records are allocated to a Customer Account yet." };
  }

  const settings = await Settings.findOne({ key: "GLOBAL" });
  const taxRate = settings?.taxRate ?? 0;

  let created = 0;
  for (const [accountId, group] of byAccount) {
    const [customer, account] = await Promise.all([
      User.findById(group[0].customer),
      CustomerAccount.findById(accountId).select("accountNumber").lean(),
    ]);
    if (!customer || !account) continue;

    const lineItems = group.map((r) => ({
      description: r.description || `CDR Charge — ${r.identifier}`,
      quantity: 1,
      unit: "",
      unitPrice: r.retailAmount,
      amount: r.retailAmount,
      cdrChargeRecord: r._id,
      cdrIdentifier: r.identifier,
      wholesaleAmount: r.wholesaleAmount,
      retailPlanName: r.retailPlanName,
      pricingMethod: r.pricingMethodUsed ?? "",
      markupPercent: r.markupPercentUsed,
      fixedPrice: r.fixedPriceUsed,
    }));

    const subtotal = roundCurrency(lineItems.reduce((sum, li) => sum + li.amount, 0));
    const taxAmount = roundCurrency(subtotal * (taxRate / 100));
    const total = roundCurrency(subtotal + taxAmount);
    const invoiceNumber = await generateInvoiceNumber();

    const invoice = await Invoice.create({
      invoiceNumber,
      customer: customer._id,
      customerAccount: account._id,
      accountNumber: account.accountNumber,
      periodMonth,
      issueDate: new Date(),
      dueDate: new Date(dueDate),
      lineItems,
      subtotal,
      taxRate,
      taxLabel: settings?.taxLabel ?? "GST",
      taxAmount,
      total,
      currency: group[0].currency || "USD",
      status: "DRAFT",
      createdBy: admin.id,
    });

    await CdrChargeRecord.updateMany(
      { _id: { $in: group.map((r) => r._id) } },
      { $set: { invoice: invoice._id } }
    );

    await ActivityLog.create({
      actor: admin.id,
      targetCustomer: customer._id,
      targetAccount: account._id,
      action: "CDR_CHARGES_INVOICED",
      meta: { invoiceNumber, chargeCount: group.length, total, accountNumber: account.accountNumber },
    });

    created++;
  }

  revalidatePath("/admin/billing");
  revalidatePath("/admin/billing/cdr-import");

  if (created === 0) return { error: "No invoices could be created." };
  const skippedNote =
    skippedNoCustomer > 0 ? ` ${skippedNoCustomer} record(s) skipped (not allocated to a Customer Account).` : "";
  return { success: `Created ${created} invoice${created === 1 ? "" : "s"}.${skippedNote}` };
}

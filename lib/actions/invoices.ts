"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { isValidObjectId } from "mongoose";
import { connectDB } from "@/lib/db/connect";
import { Invoice } from "@/models/Invoice";
import { User } from "@/models/User";
import { Subscription } from "@/models/Subscription";
import { ServicePlan } from "@/models/ServicePlan";
import { UsageRecord } from "@/models/UsageRecord";
import { Settings } from "@/models/Settings";
import { ActivityLog } from "@/models/ActivityLog";
import { CdrChargeRecord } from "@/models/CdrChargeRecord";
import { CustomerAccount } from "@/models/CustomerAccount";
import { getAuthorizedUser } from "@/lib/auth/dal";
import { generateInvoiceNumber } from "@/lib/utils/ids";
import { computeInvoiceLineItems } from "@/lib/billing/calc";
import { fromCents, roundCurrency, toCents } from "@/lib/billing/money";
import { billLinesForAmount, planLineItems, type BillablePlan } from "@/lib/billing/planLines";
import { emailInvoiceToCustomer, InvoiceEmailError } from "@/lib/billing/emailInvoice";
import { describeMailError, sendMail } from "@/lib/email/mailer";
import { invoiceReminderEmailHtml } from "@/emails/templates";
import { formatCurrency, formatDate } from "@/lib/utils/format";
import { createInvoiceSchema, markPaidSchema, updateInvoiceSchema } from "@/lib/validations/invoice";
import type { ActionState } from "@/lib/actions/customers";

function str(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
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
    subscriptionId: str(formData, "subscriptionId") || null,
    periodMonth: str(formData, "periodMonth"),
    dueDate: str(formData, "dueDate"),
    amount: str(formData, "amount") || undefined,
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

  // Every active plan on the account goes on the bill, oldest first.
  const subscriptions = await Subscription.find({ customerAccount: account._id, status: "ACTIVE" }).sort({ createdAt: 1 });
  if (subscriptions.length === 0) return { error: `Account ${account.accountNumber} has no active subscription to bill.` };

  const planDocs = await ServicePlan.find({ _id: { $in: subscriptions.map((s) => s.plan) } });
  const planById = new Map(planDocs.map((p) => [p._id.toString(), p]));
  const plans = subscriptions.map((s) => planById.get(s.plan.toString()));
  if (plans.some((p) => !p)) return { error: "One of the account's plans could not be found." };
  const activePlans = plans as NonNullable<(typeof plans)[number]>[];

  const currencies = new Set(activePlans.map((p) => (p.currency || "USD").toUpperCase()));
  if (currencies.size > 1) {
    return {
      error: `Account ${account.accountNumber} has plans in different currencies (${Array.from(currencies).join(", ")}), so they can't go on one bill. Edit the account so all its plans share one currency.`,
    };
  }
  const plan = activePlans[0];
  const billablePlans: BillablePlan[] = activePlans.map((p) => ({
    planId: p._id.toString(),
    name: p.name,
    monthlyPrice: p.monthlyPrice,
    additionalCost: p.additionalCost ?? 0,
    additionalCostLabel: p.additionalCostLabel ?? "",
  }));

  const usage = await UsageRecord.findOne({ customerAccount: account._id, periodMonth: parsed.data.periodMonth });

  const { lineItems, subtotal } =
    parsed.data.amount !== undefined
      ? {
          // The amount is pre-filled with every plan's price + additional cost. When
          // the admin kept it unchanged, each plan and fee gets its own line.
          lineItems: billLinesForAmount(billablePlans, parsed.data.amount),
          subtotal: parsed.data.amount,
        }
      : activePlans.length === 1
        ? computeInvoiceLineItems({
            planName: plan.name,
            monthlyPrice: plan.monthlyPrice,
            additionalCost: plan.additionalCost ?? 0,
            additionalCostLabel: plan.additionalCostLabel || "Additional Cost",
            dataAllowanceGB: plan.dataAllowanceGB ?? null,
            voiceMinutes: plan.voiceMinutes ?? null,
            overageRatePerGB: plan.overageRatePerGB ?? 0,
            overageRatePerMin: plan.overageRatePerMin ?? 0,
            usedDataBytes: usage?.volumeDataBytes ?? 0,
            usedVoiceMin: usage?.volumeMin ?? 0,
            extraLineItems: parsed.data.extraLineItems,
          })
        : // Usage is recorded per account, not per plan, so with several plans no
          // overage is worked out automatically; add it as an extra line if needed.
          (() => {
            const items = [
              ...planLineItems(billablePlans),
              ...parsed.data.extraLineItems.map((li) => ({ ...li, amount: roundCurrency(li.quantity * li.unitPrice) })),
            ];
            return { lineItems: items, subtotal: fromCents(items.reduce((sum, li) => sum + toCents(li.amount), 0)) };
          })();

  const settings = await Settings.findOne({ key: "GLOBAL" });
  const taxRate = parsed.data.taxRate ?? settings?.taxRate ?? 0;
  const taxAmount = Math.round(subtotal * (taxRate / 100) * 100) / 100;
  const total = Math.round((subtotal + taxAmount) * 100) / 100;

  const initialStatus = parsed.data.status ?? "DRAFT";
  const invoiceNumber = await generateInvoiceNumber();

  const invoice = await Invoice.create({
    invoiceNumber,
    customer: customer._id,
    customerAccount: account._id,
    accountNumber: account.accountNumber,
    // First plan's subscription; the line items list every plan billed.
    subscription: subscriptions[0]._id,
    periodMonth: parsed.data.periodMonth,
    issueDate: new Date(),
    dueDate: new Date(parsed.data.dueDate),
    lineItems,
    subtotal,
    taxRate,
    taxLabel: settings?.taxLabel ?? "GST",
    taxAmount,
    total,
    currency: plan.currency ?? "USD",
    status: initialStatus,
    paidDate: initialStatus === "PAID" ? new Date() : null,
    paymentMethod: initialStatus === "PAID" ? "Manual Entry" : "",
    createdBy: admin.id,
  });

  // Automatically email the invoice PDF to the customer
  try {
    const mail = await emailInvoiceToCustomer(invoice._id.toString());
    if (mail) {
      await ActivityLog.create({
        actor: admin.id,
        targetCustomer: customer._id,
        targetAccount: account._id,
        action: "INVOICE_SENT",
        meta: { invoiceNumber: invoice.invoiceNumber, autoSentOnCreate: true, delivered: mail.delivered },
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
    meta: { invoiceNumber, periodMonth: parsed.data.periodMonth, total, accountNumber: account.accountNumber },
  });

  revalidatePath("/admin/billing");
  revalidatePath(`/admin/customers/${customer._id.toString()}`);
  redirect(`/admin/billing/${invoice._id.toString()}`);
}

export async function sendInvoiceAction(invoiceId: string): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };
  if (!isValidObjectId(invoiceId)) return { error: "Invoice not found." };

  await connectDB();
  const invoice = await Invoice.findById(invoiceId).select("invoiceNumber status customer customerAccount").lean();
  if (!invoice) return { error: "Invoice not found." };
  if (invoice.status === "PAID" || invoice.status === "CANCELLED") {
    return { error: `This invoice is already ${invoice.status.toLowerCase()}.` };
  }

  // Never let a PDF or SMTP failure escape: in production an uncaught error
  // reaches the browser only as an opaque 500 "Server Components render" error.
  let mail: { delivered: boolean; to: string };
  try {
    mail = await emailInvoiceToCustomer(invoiceId);
  } catch (err) {
    if (!(err instanceof InvoiceEmailError)) console.error(`[invoices] send failed for ${invoice.invoiceNumber}:`, err);
    return { error: err instanceof InvoiceEmailError ? err.message : "Couldn't send the invoice. Check the server logs for details." };
  }
  if (!mail.delivered) {
    return { error: "Email isn't configured on this server (SMTP_HOST is not set), so the invoice was not sent." };
  }

  await ActivityLog.create({
    actor: admin.id,
    targetCustomer: invoice.customer,
    targetAccount: invoice.customerAccount ?? null,
    action: "INVOICE_SENT",
    meta: { invoiceNumber: invoice.invoiceNumber },
  });

  revalidatePath("/admin/billing");
  revalidatePath(`/admin/billing/${invoiceId}`);
  return { success: `Invoice sent to ${mail.to}.` };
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
  const taxAmount = Math.round(subtotal * (taxRate / 100) * 100) / 100;
  const total = Math.round((subtotal + taxAmount) * 100) / 100;

  const description = invoice.lineItems[0]?.description ?? "Monthly Subscription";
  invoice.set("lineItems", [
    { description, quantity: 1, unit: "month", unitPrice: subtotal, amount: subtotal },
  ]);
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

// Bulk variants of delete / purge for the billing list and Trash view. Ids
// come from the client, so anything that isn't a valid ObjectId is dropped.
function validInvoiceIds(invoiceIds: string[]): string[] {
  return Array.from(new Set(invoiceIds)).filter((id) => isValidObjectId(id));
}

export async function bulkDeleteInvoicesAction(invoiceIds: string[]): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };
  const ids = validInvoiceIds(invoiceIds);
  if (ids.length === 0) return { error: "Select at least one bill." };

  await connectDB();
  const result = await Invoice.updateMany({ _id: { $in: ids }, deletedAt: null }, { $set: { deletedAt: new Date() } });

  await ActivityLog.create({
    actor: admin.id,
    action: "INVOICE_DELETED",
    meta: { event: "BULK_DELETE", count: result.modifiedCount },
  });

  revalidatePath("/admin/billing");
  return { success: `Moved ${result.modifiedCount} bill${result.modifiedCount === 1 ? "" : "s"} to trash.` };
}

/** Permanently deletes bills that are already in Trash. */
export async function bulkPurgeInvoicesAction(invoiceIds: string[]): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };
  const ids = validInvoiceIds(invoiceIds);
  if (ids.length === 0) return { error: "Select at least one bill." };

  await connectDB();
  const result = await Invoice.deleteMany({ _id: { $in: ids }, deletedAt: { $ne: null } });

  await ActivityLog.create({
    actor: admin.id,
    action: "INVOICE_PURGED",
    meta: { event: "BULK_PURGE", count: result.deletedCount },
  });

  revalidatePath("/admin/billing");
  return { success: `Permanently deleted ${result.deletedCount} bill${result.deletedCount === 1 ? "" : "s"}.` };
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
  let firstError: string | null = null;
  for (const invoice of invoices) {
    const customer = await User.findById(invoice.customer);
    if (!customer) continue;

    const portalUrl = `${process.env.CUSTOMER_PORTAL_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/portal/bills/${invoice._id.toString()}`;
    try {
      const mail = await sendMail({
        to: customer.email,
        subject: `Payment reminder: Invoice ${invoice.invoiceNumber}`,
        html: invoiceReminderEmailHtml({
          name: customer.name,
          invoiceNumber: invoice.invoiceNumber,
          amount: formatCurrency(invoice.total, invoice.currency),
          dueDate: formatDate(invoice.dueDate),
          portalUrl,
        }),
      });
      if (!mail.delivered) {
        return { error: "Email isn't configured on this server (SMTP_HOST is not set), so no reminders were sent." };
      }
      sent++;
    } catch (err) {
      console.error(`[invoices] reminder failed for ${invoice.invoiceNumber} to ${customer.email}:`, err);
      firstError ??= describeMailError(err);
    }
  }

  await ActivityLog.create({
    actor: admin.id,
    action: "INVOICE_SENT",
    meta: { event: "BULK_REMINDER", count: sent },
  });

  revalidatePath("/admin/billing");
  if (firstError) {
    return { error: sent > 0 ? `Sent ${sent} reminder(s), but some failed: ${firstError}` : firstError };
  }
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

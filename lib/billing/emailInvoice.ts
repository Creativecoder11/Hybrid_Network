import "server-only";
import { connectDB } from "@/lib/db/connect";
import { Invoice } from "@/models/Invoice";
import { User } from "@/models/User";
import { buildInvoicePdfData } from "@/lib/billing/invoiceData";
import { describePdfError, renderInvoicePdf } from "@/lib/pdf/render";
import { describeMailError, sendMail } from "@/lib/email/mailer";
import { getAccountNotificationEmails } from "@/lib/accounts/recipients";
import { invoiceEmailHtml } from "@/emails/templates";
import { formatCurrency, formatDate } from "@/lib/utils/format";
import { isPastDue } from "@/lib/utils/timezone";

/** A failed invoice email. `message` is safe to show an admin; details go to the server log. */
export class InvoiceEmailError extends Error {}

/**
 * Emails an invoice to all authorized recipients of its account with the PDF
 * attached, stamps sentAt and moves an unpaid invoice to Due (or Overdue).
 * Throws InvoiceEmailError naming the step that failed.
 */
export async function emailInvoiceToCustomer(invoiceId: string): Promise<{ delivered: boolean; to: string }> {
  await connectDB();
  const invoice = await Invoice.findById(invoiceId);
  if (!invoice) throw new InvoiceEmailError("Invoice not found.");
  const customer = await User.findById(invoice.customer).select("name email").lean();
  if (!customer) throw new InvoiceEmailError("The invoice's customer no longer exists.");

  const recipients = await getAccountNotificationEmails(invoice.customer, invoice.customerAccount);
  const to = recipients.length > 0 ? recipients : customer.email ? [customer.email] : [];
  if (to.length === 0) throw new InvoiceEmailError("The customer has no email address.");

  let pdfBuffer: Buffer;
  try {
    const pdfData = await buildInvoicePdfData(invoiceId);
    if (!pdfData) throw new Error("buildInvoicePdfData returned null");
    pdfBuffer = await renderInvoicePdf(pdfData);
  } catch (err) {
    console.error(`[invoices] PDF generation failed for ${invoice.invoiceNumber}:`, err);
    throw new InvoiceEmailError(describePdfError(err));
  }

  const portalUrl = `${process.env.CUSTOMER_PORTAL_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/portal/bills/${invoiceId}`;
  let delivered: boolean;
  try {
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
    delivered = Boolean(mail.delivered);
  } catch (err) {
    console.error(`[invoices] email send failed for ${invoice.invoiceNumber} to ${to.join(", ")}:`, err);
    throw new InvoiceEmailError(describeMailError(err));
  }

  invoice.pdfGeneratedAt = new Date();
  if (delivered) {
    invoice.sentAt = new Date();
    if (["DRAFT", "SENT", "DUE", "OVERDUE"].includes(invoice.status)) {
      invoice.status = isPastDue(invoice.dueDate) ? "OVERDUE" : "DUE";
    }
  }
  await invoice.save();

  return { delivered, to: to.join(", ") };
}

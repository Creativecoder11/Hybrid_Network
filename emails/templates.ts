import type { UsageAlertThreshold } from "@/lib/usageAlerts/thresholds";
import { customerLoginUrl } from "@/lib/portal/urls";
import { emailLayout, emailButton, escapeHtml } from "./layout";

export function inviteEmailHtml(params: {
  name: string;
  customerId?: string | null;
  actionUrl: string;
  isTeamInvite?: boolean;
}) {
  const { name, customerId, actionUrl, isTeamInvite } = params;
  const idLine = customerId
    ? `<p style="margin:0 0 4px;color:#9CA3AF;">Your Customer ID</p>
       <p style="margin:0 0 16px;font-size:18px;font-weight:700;color:#4ADE80;">${escapeHtml(customerId)}</p>`
    : "";

  return emailLayout(`
    <p style="margin:0 0 16px;font-size:20px;color:#F9FAFB;">Your Hybrid Networks account is ready</p>
    <p style="margin:0 0 16px;">Hi ${escapeHtml(name)},</p>
    <p style="margin:0 0 16px;">
      ${
        isTeamInvite
          ? "An administrator account has been created for you on the Hybrid Networks Portal."
          : "Your account with Hybrid Networks has been created."
      }
      Set a password to activate it and sign in.
    </p>
    ${idLine}
    ${emailButton("Set Your Password", actionUrl)}
    <p style="margin:16px 0 0;color:#9CA3AF;font-size:13px;">
      This link expires in 72 hours. If you did not expect this email, you can safely ignore it.
    </p>
  `, { customer: !isTeamInvite });
}

export function passwordResetEmailHtml(params: { name: string; actionUrl: string; isCustomer: boolean }) {
  return emailLayout(`
    <p style="margin:0 0 16px;font-size:20px;color:#F9FAFB;">Reset your password</p>
    <p style="margin:0 0 16px;">Hi ${escapeHtml(params.name)},</p>
    <p style="margin:0 0 16px;">We received a request to reset your Hybrid Networks account password.</p>
    ${emailButton("Reset Password", params.actionUrl)}
    <p style="margin:16px 0 0;color:#9CA3AF;font-size:13px;">
      This link expires in 1 hour. If you did not request this, you can safely ignore this email.
    </p>
  `, { customer: params.isCustomer });
}

export function invoiceEmailHtml(params: {
  name: string;
  invoiceNumber: string;
  amount: string;
  dueDate: string;
}) {
  return emailLayout(`
    <p style="margin:0 0 16px;font-size:20px;color:#F9FAFB;">Invoice ${params.invoiceNumber}</p>
    <p style="margin:0 0 16px;">Hi ${escapeHtml(params.name)},</p>
    <p style="margin:0 0 16px;">
      Your invoice <strong>${params.invoiceNumber}</strong> for <strong>${params.amount}</strong>
      is now available. Payment is due by <strong>${params.dueDate}</strong>.
    </p>
    ${emailButton("Sign In to the Portal", customerLoginUrl())}
    <p style="margin:16px 0 0;color:#9CA3AF;font-size:13px;">
      A PDF copy of this invoice is attached to this email.
    </p>
  `, { customer: true });
}

export function invoiceReminderEmailHtml(params: {
  name: string;
  invoiceNumber: string;
  amount: string;
  dueDate: string;
}) {
  return emailLayout(`
    <p style="margin:0 0 16px;font-size:20px;color:#F9FAFB;">Payment reminder: ${params.invoiceNumber}</p>
    <p style="margin:0 0 16px;">Hi ${escapeHtml(params.name)},</p>
    <p style="margin:0 0 16px;">
      This is a friendly reminder that invoice <strong>${params.invoiceNumber}</strong> for
      <strong>${params.amount}</strong> was due on <strong>${params.dueDate}</strong> and remains unpaid.
    </p>
    ${emailButton("Sign In to the Portal", customerLoginUrl())}
  `, { customer: true });
}

export function temporaryCredentialsEmailHtml(params: {
  name: string;
  companyName?: string | null;
  customerId?: string | null;
  email: string;
  temporaryPassword: string;
  expiresAt: string;
  accountNumbers?: string[];
}) {
  const { name, companyName, customerId, email, temporaryPassword, expiresAt, accountNumbers = [] } = params;
  // Table rows, not divs: Outlook drops padding on divs.
  const row = (label: string, value: string, valueStyle: string) =>
    `<tr>
       <td style="padding:10px 16px;">
         <p style="margin:0 0 4px;font-size:12px;color:#9CA3AF;text-transform:uppercase;letter-spacing:0.5px;">${label}</p>
         <p style="margin:0;word-break:break-word;${valueStyle}">${value}</p>
       </td>
     </tr>`;

  return emailLayout(`
    <p style="margin:0 0 16px;font-size:20px;font-weight:700;color:#F9FAFB;">You're invited to the Hybrid Networks Customer Portal</p>
    <p style="margin:0 0 16px;">Hi ${escapeHtml(name)},</p>
    <p style="margin:0 0 16px;">
      A portal login has been created for you${companyName ? ` on behalf of <strong>${escapeHtml(companyName)}</strong>` : ""}.
      Sign in with the temporary password below to view your devices, usage, plans and bills.
    </p>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#111827" style="margin:20px 0;background-color:#111827;border:1px solid #374151;border-radius:8px;border-collapse:separate;">
      ${customerId ? row("Customer ID", escapeHtml(customerId), "font-size:16px;font-weight:700;color:#4ADE80;font-family:monospace;") : ""}
      ${accountNumbers.length > 0 ? row(accountNumbers.length === 1 ? "Customer Account" : "Customer Accounts", accountNumbers.map(escapeHtml).join(", "), "font-size:15px;font-weight:600;color:#F9FAFB;font-family:monospace;") : ""}
      ${row("Login Email", escapeHtml(email), "font-size:15px;font-weight:600;color:#F9FAFB;")}
      ${row("Temporary Password", escapeHtml(temporaryPassword), "font-size:18px;font-weight:700;color:#F59E0B;font-family:monospace;letter-spacing:1px;")}
    </table>

    ${emailButton("Sign In to the Portal", customerLoginUrl())}

    <p style="margin:20px 0 8px;font-size:14px;font-weight:600;color:#F9FAFB;">What happens next</p>
    <ol style="margin:0 0 16px;padding-left:20px;color:#D1D5DB;font-size:13px;line-height:1.6;">
      <li>Sign in with your email and the temporary password.</li>
      <li>You'll be asked to choose a new, permanent password straight away.</li>
      <li>You'll then land on your customer dashboard.</li>
    </ol>

    <p style="margin:16px 0 0;color:#9CA3AF;font-size:13px;">
      This temporary password expires on <strong>${escapeHtml(expiresAt)}</strong>. If it expires, ask your
      administrator to re-send the invitation. Never share this password with anyone.
    </p>
  `, { customer: true });
}

export function unallocatedCdrAlertEmailHtml(params: {
  fileName: string;
  uploadedBy: string;
  totalRows: number;
  allocatedRows: number;
  unallocatedRows: number;
  reasons: { label: string; count: number }[];
  reportUrl: string;
}) {
  const reasonRows = params.reasons
    .map(
      (r) =>
        `<tr><td style="padding:4px 0;color:#D1D5DB;">${escapeHtml(r.label)}</td><td style="padding:4px 0;text-align:right;color:#F59E0B;font-weight:700;">${r.count}</td></tr>`
    )
    .join("");
  return emailLayout(`
    <p style="margin:0 0 16px;font-size:20px;font-weight:700;color:#F59E0B;">Unallocated CDR records found</p>
    <p style="margin:0 0 16px;">
      <strong>${params.unallocatedRows}</strong> of ${params.totalRows} record(s) in
      <strong>${escapeHtml(params.fileName)}</strong> (uploaded by ${escapeHtml(params.uploadedBy)}) could not be allocated
      to a Customer Account and Product Code. ${params.allocatedRows} record(s) were allocated normally.
    </p>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;font-size:13px;">${reasonRows}</table>
    <p style="margin:0 0 16px;color:#9CA3AF;font-size:13px;">
      No customers or accounts were created automatically. Add the missing Customer Account or Product Code, then
      reprocess the upload from the report.
    </p>
    ${emailButton("View Report", params.reportUrl)}
  `);
}

export function slashWriteOperationEmailHtml(params: {
  operation: string;
  apiName: string;
  status: string;
  occurredAt: string;
  initiatedBy: string;
  customerName?: string | null;
  accountNumber?: string | null;
  slashAccountNumber?: string | null;
  serviceLineNumber?: string | null;
  deviceId?: string | null;
  kitSerialNumber?: string | null;
  product?: string | null;
  reference?: string | null;
}) {
  const rows: [string, string | null | undefined][] = [
    ["Operation", params.operation],
    ["API action", params.apiName],
    ["Result", params.status],
    ["Date / time (UTC)", params.occurredAt],
    ["Hybrid Networks customer", params.customerName],
    ["Customer Account Number", params.accountNumber],
    ["Starlink account number", params.slashAccountNumber],
    ["Service line", params.serviceLineNumber],
    ["Device / terminal ID", params.deviceId],
    ["KIT serial number", params.kitSerialNumber],
    ["Product / service", params.product],
    ["API reference", params.reference],
    ["Initiated by", params.initiatedBy],
  ];
  const table = rows
    .filter(([, v]) => v)
    .map(
      ([k, v]) =>
        `<tr><td style="padding:6px 12px 6px 0;color:#9CA3AF;white-space:nowrap;vertical-align:top;">${escapeHtml(k)}</td><td style="padding:6px 0;color:#F9FAFB;font-family:monospace;">${escapeHtml(v)}</td></tr>`
    )
    .join("");
  return emailLayout(`
    <p style="margin:0 0 16px;font-size:18px;font-weight:700;color:#F9FAFB;">SLASH WRITE operation performed</p>
    <p style="margin:0 0 16px;">
      Automated notice from the Hybrid Networks portal: the following WRITE operation was submitted to the SLASH
      Starlink passthrough API and accepted.
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="font-size:13px;">${table}</table>
  `);
}

export function adminTicketOpenedEmailHtml(params: {
  name: string;
  ticketNumber: string;
  subject: string;
  message: string;
  portalUrl: string;
}) {
  return emailLayout(`
    <p style="margin:0 0 16px;font-size:20px;color:#F9FAFB;">New support ticket ${escapeHtml(params.ticketNumber)}</p>
    <p style="margin:0 0 16px;">Hi ${escapeHtml(params.name)},</p>
    <p style="margin:0 0 16px;">Our support team has opened a ticket on your account:</p>
    <p style="margin:0 0 8px;font-weight:700;color:#F9FAFB;">${escapeHtml(params.subject)}</p>
    <p style="margin:0 0 16px;white-space:pre-line;">${escapeHtml(params.message)}</p>
    ${emailButton("View Ticket", params.portalUrl)}
    <p style="margin:16px 0 0;color:#9CA3AF;font-size:13px;">
      You can reply to this ticket from the Support page of your customer portal.
    </p>
  `, { customer: true });
}

// ---------------------------------------------------------------------------
// Monthly data-usage notices (25% / 50% / 75% / 100%). The 25-75% wording is
// the approved Hybrid Networks Support copy; the 100% advice follows the same
// voice. Only the advice paragraphs differ per level.
// Sent by lib/usageAlerts/run.ts.

const USAGE_ALERT_COPY: Record<UsageAlertThreshold, { advice: string; support: string }> = {
  25: {
    advice:
      "No action is required at this stage. We recommend monitoring your data usage throughout the remainder of the billing period to avoid potential excess data charges.",
    support:
      "Should you require additional data or assistance reviewing your service plan, please contact our support team.",
  },
  50: {
    advice:
      "No immediate action is required. However, we recommend monitoring your data usage closely throughout the remainder of the billing period to avoid exceeding your monthly allowance and incurring potential excess data charges.",
    support:
      "Should you require additional data or assistance reviewing your current service plan, please contact our support team.",
  },
  75: {
    advice:
      "We recommend closely monitoring your data usage for the remainder of the billing period, as you are approaching your monthly data limit. Exceeding your monthly allowance may result in additional data charges, depending on your service plan.",
    support:
      "Should you require additional data or wish to review your current service plan to accommodate your usage requirements, please contact our support team.",
  },
  // Also sent when usage is already past the allowance, so nothing here may
  // state an exact figure beyond "fully used".
  100: {
    advice:
      "Your monthly data allowance for the current billing period has now been fully used. Any further data usage before the end of the billing period may result in additional data charges, depending on your service plan.",
    support:
      "Should you require additional data or wish to review your current service plan to accommodate your usage requirements, please contact our support team at your earliest convenience.",
  },
};

const SUPPORT_SIGNATURE = {
  team: "Hybrid Networks Support Team",
  phone: "1300 491 758",
  phoneHref: "tel:1300491758",
  website: "www.hybridnetworks.net.au",
  websiteHref: "https://www.hybridnetworks.net.au",
  tagline: "Bridging the gap, Connecting the world.",
  noReply: "This is an automated service notification. Please do not reply directly to this email.",
};

export function usageAlertEmail(params: { threshold: UsageAlertThreshold; accountNumber: string }): {
  subject: string;
  html: string;
  text: string;
} {
  const { threshold } = params;
  const remaining = 100 - threshold;
  const copy = USAGE_ALERT_COPY[threshold];
  // Account numbers are admin-entered; keep them to one line in the header.
  const account = params.accountNumber.replace(/[\r\n]+/g, " ").trim();
  const subject = `Data usage alert: ${threshold}% of your monthly data allowance used${account ? ` (Account ${account})` : ""}`;

  // Portal tokens: green, amber, red (app/globals.css).
  const accent = threshold >= 100 ? "#F87171" : threshold >= 75 ? "#F59E0B" : "#4ADE80";
  const row = (label: string, value: string, color = "#F9FAFB") =>
    `<tr>
       <td style="padding:6px 0;color:#9CA3AF;font-size:14px;">${label}</td>
       <td style="padding:6px 0;text-align:right;color:${color};font-size:14px;font-weight:700;white-space:nowrap;">${value}</td>
     </tr>`;

  const html = emailLayout(
    `
    <p style="margin:0 0 16px;">Dear Customer,</p>
    <p style="margin:0 0 20px;">
      This is an automated notification from Hybrid Networks Support to advise that you have reached
      <strong style="color:#F9FAFB;">${threshold}% of your monthly data allowance</strong> for the current billing period.
    </p>

    <div style="margin:0 0 20px;padding:16px;background-color:#111827;border:1px solid #374151;border-radius:8px;">
      <p style="margin:0 0 12px;font-size:14px;font-weight:700;color:#F9FAFB;">Current usage status:</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 8px;">
        <tr>
          <td width="${threshold}%" style="height:6px;background-color:${accent};font-size:0;line-height:0;">&nbsp;</td>${
            // A 0%-wide cell still renders a sliver in some clients; leave it out.
            remaining > 0
              ? `\n          <td width="${remaining}%" style="height:6px;background-color:#374151;font-size:0;line-height:0;">&nbsp;</td>`
              : ""
          }
        </tr>
      </table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        ${row("Monthly data allowance consumed", `${threshold}%`, accent)}
        ${row("Remaining data allowance", `${remaining}%`)}
        ${row("Service status", "Active", "#4ADE80")}
      </table>
    </div>

    <p style="margin:0 0 16px;">${copy.advice}</p>
    <p style="margin:0 0 24px;">${copy.support}</p>

    <p style="margin:0 0 16px;">Kind regards,</p>
    <p style="margin:0 0 16px;">
      <strong style="color:#F9FAFB;">${SUPPORT_SIGNATURE.team}</strong><br />
      Phone: <a href="${SUPPORT_SIGNATURE.phoneHref}" style="color:#4ADE80;text-decoration:none;">${SUPPORT_SIGNATURE.phone}</a><br />
      Website: <a href="${SUPPORT_SIGNATURE.websiteHref}" style="color:#4ADE80;text-decoration:none;">${SUPPORT_SIGNATURE.website}</a>
    </p>
    <p style="margin:0;color:#9CA3AF;font-style:italic;">${SUPPORT_SIGNATURE.tagline}</p>
  `,
    { footerHtml: SUPPORT_SIGNATURE.noReply, customer: true }
  );

  const text = [
    "Dear Customer,",
    "",
    `This is an automated notification from Hybrid Networks Support to advise that you have reached ${threshold}% of your monthly data allowance for the current billing period.`,
    "",
    "Current usage status:",
    `• Monthly data allowance consumed: ${threshold}%`,
    `• Remaining data allowance: ${remaining}%`,
    "• Service status: Active",
    "",
    copy.advice,
    "",
    copy.support,
    "",
    "Kind regards,",
    "",
    SUPPORT_SIGNATURE.team,
    `Phone: ${SUPPORT_SIGNATURE.phone}`,
    `Website: ${SUPPORT_SIGNATURE.website}`,
    `Customer Portal: ${customerLoginUrl()}`,
    "",
    SUPPORT_SIGNATURE.tagline,
    "",
    SUPPORT_SIGNATURE.noReply,
  ].join("\n");

  return { subject, html, text };
}

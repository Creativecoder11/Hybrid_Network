import { customerLoginUrl, customerPortalUrl } from "@/lib/portal/urls";

/** Escapes a value for interpolation into email HTML (names, codes, file names...). */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const DEFAULT_FOOTER_HTML =
  "Hybrid Networks &middot; This is an automated message, please do not reply directly to this email.";

/**
 * `footerHtml` replaces the default footer line; it is inserted as-is, so escape any dynamic values.
 * `customer` adds the customer portal sign-in link; set it on every email that goes to a customer.
 */
export function emailLayout(bodyHtml: string, options?: { footerHtml?: string; customer?: boolean }): string {
  const loginUrl = escapeHtml(customerLoginUrl());
  const portalLine = options?.customer
    ? `Customer Portal: <a href="${loginUrl}" style="color:#4ADE80;text-decoration:none;">${loginUrl}</a><br />`
    : "";
  const footerHtml = portalLine + (options?.footerHtml ?? DEFAULT_FOOTER_HTML);
  // Fluid up to 480px; Outlook ignores max-width, so it gets a fixed-width wrapper table.
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="dark" />
    <meta name="supported-color-schemes" content="dark" />
  </head>
  <body style="margin:0;padding:0;background-color:#0B0F14;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0B0F14" style="background-color:#0B0F14;">
      <tr>
        <td align="center" style="padding:32px 12px;">
          <!--[if mso]><table role="presentation" width="480" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#161B22" style="width:100%;max-width:480px;background-color:#161B22;border:1px solid #232A33;border-radius:16px;border-collapse:separate;">
            <tr>
              <td align="left" style="padding:24px;border-bottom:1px solid #232A33;">
                <img src="${escapeHtml(customerPortalUrl("/hybrid-logo.png"))}" alt="HYBRID NETWORKS" width="170" style="display:block;width:170px;max-width:100%;height:auto;border:0;outline:none;color:#4ADE80;font-size:18px;font-weight:800;letter-spacing:0.5px;" />
              </td>
            </tr>
            <tr>
              <td align="left" style="padding:28px 24px;color:#E5E7EB;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;word-break:break-word;">
                ${bodyHtml}
              </td>
            </tr>
            <tr>
              <td align="left" style="padding:20px 24px;border-top:1px solid #232A33;color:#9CA3AF;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.6;">
                ${footerHtml}
              </td>
            </tr>
          </table>
          <!--[if mso]></td></tr></table><![endif]-->
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function emailButton(label: string, url: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;">
    <tr>
      <td align="center" bgcolor="#3B82F6" style="border-radius:10px;background-color:#3B82F6;padding:12px 28px;">
        <a href="${escapeHtml(url)}" style="display:inline-block;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:700;text-decoration:none;">${label}</a>
      </td>
    </tr>
  </table>`;
}

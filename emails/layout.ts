/** Escapes a value for interpolation into email HTML (names, codes, file names...). */
export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getLogoUrl(): string {
  const base = (
    process.env.CUSTOMER_PORTAL_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "https://login.hybridnetworks.net.au"
  ).replace(/\/+$/, "");
  const domainRoot = base.replace(/\/login$/, "");
  return `${domainRoot}/hybrid-logo.png`;
}

const DEFAULT_FOOTER_HTML =
  "Hybrid Networks &middot; This is an automated message, please do not reply directly to this email.";

/** `footerHtml` replaces the default footer line; it is inserted as-is, so escape any dynamic values. */
export function emailLayout(bodyHtml: string, options?: { footerHtml?: string }): string {
  const logoUrl = getLogoUrl();
  const footerHtml = options?.footerHtml ?? DEFAULT_FOOTER_HTML;
  return `<!DOCTYPE html>
<html>
  <body style="margin:0;padding:0;background-color:#0B0F14;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#0B0F14;padding:32px 0;">
      <tr>
        <td align="center">
          <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="background-color:#161B22;border:1px solid #232A33;border-radius:16px;overflow:hidden;">
            <tr>
              <td style="padding:24px 32px;border-bottom:1px solid #232A33;">
                <img src="https://i.ibb.co.com/HfNsrH0Z/hybrid-logo.png" alt="HYBRID NETWORKS" width="170" style="display:block;max-width:170px;height:auto;border:0;outline:none;color:#4ADE80;font-size:18px;font-weight:800;letter-spacing:0.5px;" />
              </td>
            </tr>
            <tr>
              <td style="padding:32px;color:#E5E7EB;font-size:15px;line-height:1.6;">
                ${bodyHtml}
              </td>
            </tr>
            <tr>
              <td style="padding:20px 32px;border-top:1px solid #232A33;color:#6B7280;font-size:12px;">
                ${footerHtml}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function emailButton(label: string, url: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0;">
    <tr>
      <td style="border-radius:10px;background-color:#3B82F6;">
        <a href="${url}" style="display:inline-block;padding:12px 28px;color:#ffffff;font-size:14px;font-weight:700;text-decoration:none;border-radius:10px;">${label}</a>
      </td>
    </tr>
  </table>`;
}

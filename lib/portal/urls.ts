// Base URLs for links in emails. Pure (env only), so templates and tests can use it.
//
// Customer emails are mostly sent by the ADMIN deployment, whose own
// NEXT_PUBLIC_APP_URL is the admin domain. So a customer link must never fall
// back to it: anything that isn't clearly a customer address is replaced by
// the production customer portal.

const DEFAULT_CUSTOMER_PORTAL_ORIGIN = "https://login.hybridnetworks.net.au";

function parseUrl(value: string | undefined): URL | null {
  try {
    const url = new URL((value ?? "").trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

function isLocal(url: URL): boolean {
  return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname.endsWith(".local");
}

/** Origin of the customer portal, without a trailing slash. Never the admin domain. */
export function customerPortalOrigin(): string {
  const adminHost = parseUrl(process.env.ADMIN_PORTAL_URL)?.host;
  for (const value of [process.env.CUSTOMER_PORTAL_URL, process.env.NEXT_PUBLIC_APP_URL]) {
    const url = parseUrl(value);
    if (!url || url.host === adminHost || url.hostname.startsWith("admin.")) continue;
    if (isLocal(url) && process.env.NODE_ENV === "production") continue;
    return url.origin;
  }
  return DEFAULT_CUSTOMER_PORTAL_ORIGIN;
}

/** Absolute customer portal URL for a path such as "/portal/bills". */
export function customerPortalUrl(path: string): string {
  return `${customerPortalOrigin()}${path}`;
}

export function customerLoginUrl(): string {
  return customerPortalUrl("/login");
}

/** Absolute admin portal URL. Only for emails to administrators and staff. */
export function adminPortalUrl(path: string): string {
  const base = process.env.ADMIN_PORTAL_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  return `${base.replace(/\/+$/, "")}${path}`;
}

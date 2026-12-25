// Rules for admin "Preview as Customer" (read-only portal impersonation).
// Pure: no database, cookies or Next.js imports, so they can be unit tested.
// The flow itself lives in lib/auth/impersonation.ts.

export const PREVIEW_READ_ONLY_ERROR = "Preview mode is read-only.";

/** How long a preview session lasts before the admin has to start it again. */
export const PREVIEW_SESSION_TTL = "2h";
export const PREVIEW_SESSION_SECONDS = 2 * 60 * 60;

/** Cross-domain handoff tokens (start / exit) are good for one use within this window. */
export const HANDOFF_TTL = "60s";
export const HANDOFF_TTL_SECONDS = 60;

export const PREVIEW_ADMIN_ROLES = ["SUPER_ADMIN", "SUB_ADMIN"] as const;

export const DEFAULT_PREVIEW_RETURN_TO = "/admin/customers";

const OBJECT_ID = /^[a-f0-9]{24}$/i;

export function isObjectIdString(value: unknown): value is string {
  return typeof value === "string" && OBJECT_ID.test(value);
}

/**
 * Where "Exit Preview" may send the admin: only a relative /admin path made of
 * plain path characters. Rejects absolute and protocol-relative URLs ("//x"),
 * backslashes, dot segments, queries and fragments, so it can never become an
 * open redirect.
 */
export function isSafeAdminReturnTo(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 200) return false;
  if (!/^\/admin(\/[A-Za-z0-9_-]+)*\/?$/.test(value)) return false;
  return true;
}

export function safeAdminReturnTo(value: unknown): string {
  return isSafeAdminReturnTo(value) ? value : DEFAULT_PREVIEW_RETURN_TO;
}

export function isPreviewAdminRole(role: unknown): boolean {
  return typeof role === "string" && (PREVIEW_ADMIN_ROLES as readonly string[]).includes(role);
}

/**
 * For customer-side mutations: returns the read-only error while an admin is
 * previewing the portal, otherwise null.
 */
export function previewReadOnlyError(
  user: { impersonation?: unknown } | null | undefined
): { error: string } | null {
  return user?.impersonation ? { error: PREVIEW_READ_ONLY_ERROR } : null;
}

type PreviewTargetUser = {
  id: string;
  role: string;
  status: string;
  /** Parent Customer Profile id for an additional portal user; null/undefined for the profile's own login. */
  customerProfile?: string | null;
};

/**
 * Why this login can't be previewed, or null when it can. Only customer logins
 * of the given profile qualify; suspended ones are refused (they can't sign in
 * either). Invited customers who haven't set a password yet are allowed.
 */
export function previewTargetError(
  profileId: string,
  profile: { role: string; status: string; customerProfile?: string | null } | null,
  target: PreviewTargetUser | null
): string | null {
  if (!profile || profile.role !== "CUSTOMER" || profile.customerProfile) return "Customer not found.";
  if (!target || target.role !== "CUSTOMER") return "Only customer portal logins can be previewed.";
  // Either the profile's own login, or an additional portal user of this profile.
  if (target.id !== profileId && target.customerProfile !== profileId) return "That portal user belongs to another customer.";
  if (profile.status === "SUSPENDED") return "This customer is suspended. Reactivate the customer to preview their portal.";
  if (target.status === "SUSPENDED") return "This portal user is suspended. Reactivate them to preview their portal.";
  return null;
}

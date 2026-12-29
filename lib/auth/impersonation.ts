import "server-only";
import { cookies, headers } from "next/headers";
import { connectDB } from "@/lib/db/connect";
import { User } from "@/models/User";
import { ActivityLog } from "@/models/ActivityLog";
import { SELECTED_ACCOUNT_COOKIE } from "@/lib/accounts/access";
import { signHandoffToken, verifyHandoffToken } from "@/lib/auth/jwt";
import {
  clearSessionBackup,
  backUpCurrentSession,
  createPreviewSession,
  createSession,
  deleteSession,
  getSession,
  readSessionBackup,
  restoreSessionToken,
} from "@/lib/auth/session";
import {
  DEFAULT_PREVIEW_RETURN_TO,
  isObjectIdString,
  isPreviewAdminRole,
  previewTargetError,
  safeAdminReturnTo,
} from "@/lib/auth/previewRules";

// Admin "Preview as Customer": an admin views /portal exactly as one customer
// login sees it, read-only, then returns to the admin portal.
//
// Same origin (PORTAL_MODE unset, or localhost): the admin's session cookie is
// parked in hn_admin_session and hn_session becomes a 2-hour read-only preview
// session. Exit Preview puts the admin's session back.
//
// Subdomain split (PORTAL_MODE=admin / customer with ADMIN_PORTAL_URL and
// CUSTOMER_PORTAL_URL): cookies can't cross domains, so the admin domain hands
// over a 60-second, single-use signed token to the customer domain's
// /api/auth/impersonate, which sets the preview session there. Exit Preview
// hands a matching token back to the admin domain's /api/auth/impersonate/exit.
// The admin's own session on the admin domain is never touched.
//
// Every preview session is re-checked on each request (lib/auth/dal.ts): the
// admin must still be an active SUPER_ADMIN / SUB_ADMIN, and every customer
// mutation refuses to run while one is active.

const PORTAL_MODE = process.env.PORTAL_MODE;
const ADMIN_PORTAL_URL = process.env.ADMIN_PORTAL_URL;
const CUSTOMER_PORTAL_URL = process.env.CUSTOMER_PORTAL_URL;

/** Handoff ids are looked up in the activity log only this far back (tokens live 60 s). */
const HANDOFF_REPLAY_WINDOW_MS = 10 * 60 * 1000;

type PreviewTarget = { userId: string; email: string; profileId: string };

/** Same rule as proxy.ts: local development serves both portals from one origin. */
async function isLocalRequest(): Promise<boolean> {
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0].trim().toLowerCase();
  const hostname = host.startsWith("[") ? host.slice(1, host.indexOf("]")) : host.replace(/:\d+$/, "");
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname.endsWith(".local");
}

/** The other portal's base URL when this instance is one half of a subdomain split; null on a single origin. */
async function otherPortalBase(other: "customer" | "admin"): Promise<string | null> {
  if (await isLocalRequest()) return null;
  if (other === "customer") return PORTAL_MODE === "admin" && CUSTOMER_PORTAL_URL ? CUSTOMER_PORTAL_URL : null;
  return PORTAL_MODE === "customer" && ADMIN_PORTAL_URL ? ADMIN_PORTAL_URL : null;
}

/** Where to send the browser when a handoff fails: back to the admin portal if we know where it is. */
function adminFallbackUrl(path = DEFAULT_PREVIEW_RETURN_TO): string {
  const safe = safeAdminReturnTo(path);
  return PORTAL_MODE === "customer" && ADMIN_PORTAL_URL ? new URL(safe, ADMIN_PORTAL_URL).toString() : safe;
}

async function activeAdmin(adminId: string) {
  if (!isObjectIdString(adminId)) return null;
  const admin = await User.findById(adminId).select("name role status").lean();
  return admin && admin.status === "ACTIVE" && isPreviewAdminRole(admin.role) ? admin : null;
}

async function clearSelectedAccount() {
  (await cookies()).delete(SELECTED_ACCOUNT_COOKIE);
}

async function logPreview(
  action: "PORTAL_PREVIEW_STARTED" | "PORTAL_PREVIEW_ENDED",
  adminId: string,
  target: PreviewTarget,
  meta: Record<string, unknown>
) {
  await ActivityLog.create({
    actor: adminId,
    targetCustomer: target.profileId,
    action,
    meta: { targetUserId: target.userId, targetEmail: target.email, ...meta },
  });
}

/** True when this handoff token was already used (it is logged when consumed). */
async function handoffAlreadyUsed(action: "PORTAL_PREVIEW_STARTED" | "PORTAL_PREVIEW_ENDED", handoffId: string) {
  return Boolean(
    await ActivityLog.exists({
      action,
      "meta.handoffId": handoffId,
      createdAt: { $gte: new Date(Date.now() - HANDOFF_REPLAY_WINDOW_MS) },
    })
  );
}

/**
 * The login to preview: the Customer Profile's own login, or one of its
 * additional portal users. Refuses admins, other customers' users and
 * suspended logins.
 */
export async function resolvePreviewTarget(
  profileId: string,
  portalUserId?: string | null
): Promise<PreviewTarget | { error: string }> {
  if (!isObjectIdString(profileId) || (portalUserId && !isObjectIdString(portalUserId))) {
    return { error: "Customer not found." };
  }
  await connectDB();
  const fields = "role status customerProfile email";
  const profile = await User.findById(profileId).select(fields).lean();
  const target =
    portalUserId && portalUserId !== profileId ? await User.findById(portalUserId).select(fields).lean() : profile;

  const error = previewTargetError(
    profileId,
    profile && { role: profile.role, status: profile.status, customerProfile: profile.customerProfile?.toString() ?? null },
    target && {
      id: target._id.toString(),
      role: target.role,
      status: target.status,
      customerProfile: target.customerProfile?.toString() ?? null,
    }
  );
  if (error || !target) return { error: error ?? "Customer not found." };
  return { userId: target._id.toString(), email: target.email, profileId };
}

/**
 * Starts a preview for an admin who has already been authorized. Returns the
 * URL to send the browser to: /portal on a single origin, or the customer
 * domain's handoff URL in a subdomain split.
 */
export async function startPreview(adminId: string, target: PreviewTarget): Promise<string> {
  const returnTo = safeAdminReturnTo(`/admin/customers/${target.profileId}`);

  const customerBase = await otherPortalBase("customer");
  if (customerBase) {
    const token = await signHandoffToken("impersonate", { targetUserId: target.userId, adminId, returnTo });
    const url = new URL("/api/auth/impersonate", customerBase);
    url.searchParams.set("token", token);
    return url.toString();
  }

  if (!(await backUpCurrentSession())) throw new Error("No admin session to back up.");
  await createPreviewSession(target.userId, adminId, returnTo);
  await clearSelectedAccount();
  await logPreview("PORTAL_PREVIEW_STARTED", adminId, target, { mode: "same-origin" });
  return "/portal";
}

/**
 * Customer domain (subdomain split): turns a start handoff token into a preview
 * session. Everything is re-checked, since the token was issued elsewhere.
 * Returns where to send the browser.
 */
export async function consumeStartHandoff(token: string | null): Promise<string> {
  // Only the customer half of a subdomain split hosts handed-over previews; anywhere
  // else this would replace the admin's own session without a backup.
  if (PORTAL_MODE !== "customer") return adminFallbackUrl();

  const claims = await verifyHandoffToken(token, "impersonate");
  // Unverified visitor, possibly a customer: don't reveal the admin domain.
  if (!claims) return "/login";

  await connectDB();
  if (await handoffAlreadyUsed("PORTAL_PREVIEW_STARTED", claims.handoffId)) return adminFallbackUrl(claims.returnTo);
  if (!(await activeAdmin(claims.adminId))) return adminFallbackUrl(claims.returnTo);

  const targetUser = await User.findById(claims.targetUserId).select("customerProfile").lean();
  const profileId = targetUser?.customerProfile?.toString() ?? claims.targetUserId;
  const target = await resolvePreviewTarget(profileId, claims.targetUserId);
  if ("error" in target) return adminFallbackUrl(claims.returnTo);

  await createPreviewSession(target.userId, claims.adminId, claims.returnTo);
  await clearSessionBackup();
  await clearSelectedAccount();
  await logPreview("PORTAL_PREVIEW_STARTED", claims.adminId, target, { mode: "handoff", handoffId: claims.handoffId });
  return "/portal";
}

/**
 * Ends the preview on whichever domain holds it. Same origin: restores the
 * admin's parked session (or, if it's gone, signs the admin in again after
 * checking they are still an active admin). Subdomain split: drops the preview
 * session and hands back to the admin domain. Returns where to send the browser.
 */
export async function endPreview(): Promise<string> {
  const session = await getSession();
  await clearSelectedAccount();
  if (!session?.impersonatedBy) {
    if (!session) return "/login";
    return session.role === "CUSTOMER" ? "/portal" : "/admin";
  }

  const adminId = session.impersonatedBy;
  const returnTo = safeAdminReturnTo(session.returnTo);
  await connectDB();
  const targetUser = await User.findById(session.userId).select("email customerProfile").lean();
  const target: PreviewTarget = {
    userId: session.userId,
    email: targetUser?.email ?? "",
    profileId: targetUser?.customerProfile?.toString() ?? session.userId,
  };

  const adminBase = await otherPortalBase("admin");
  if (adminBase) {
    const token = await signHandoffToken("impersonate-exit", { targetUserId: session.userId, adminId, returnTo });
    await deleteSession();
    const url = new URL("/api/auth/impersonate/exit", adminBase);
    url.searchParams.set("token", token);
    return url.toString();
  }

  const admin = await activeAdmin(adminId);
  if (!admin) {
    // The admin was suspended or demoted during the preview: no way back in.
    await deleteSession();
    return "/login";
  }
  const backup = await readSessionBackup();
  if (backup && backup.session.userId === adminId && isPreviewAdminRole(backup.session.role)) {
    await restoreSessionToken(backup.token, backup.expiresAt);
  } else {
    await createSession(adminId, admin.role, false);
  }
  await logPreview("PORTAL_PREVIEW_ENDED", adminId, target, { mode: "same-origin" });
  return returnTo;
}

/**
 * Admin domain (subdomain split): finishes "Exit Preview". The admin's session
 * here is normally still valid and is kept; a new one is issued only if it has
 * lapsed, and only for an admin who is still active. Returns where to go.
 */
export async function consumeExitHandoff(token: string | null): Promise<string> {
  // Only the admin half of a subdomain split receives exit handoffs.
  if (PORTAL_MODE !== "admin") return "/login";

  const claims = await verifyHandoffToken(token, "impersonate-exit");
  if (!claims) return DEFAULT_PREVIEW_RETURN_TO;

  await connectDB();
  if (await handoffAlreadyUsed("PORTAL_PREVIEW_ENDED", claims.handoffId)) return claims.returnTo;
  const admin = await activeAdmin(claims.adminId);
  if (!admin) return "/login";

  const current = await getSession();
  const hasAdminSession = Boolean(current && !current.impersonatedBy && isPreviewAdminRole(current.role));
  if (!hasAdminSession) await createSession(claims.adminId, admin.role, false);

  const targetUser = await User.findById(claims.targetUserId).select("email customerProfile").lean();
  await logPreview(
    "PORTAL_PREVIEW_ENDED",
    claims.adminId,
    {
      userId: claims.targetUserId,
      email: targetUser?.email ?? "",
      profileId: targetUser?.customerProfile?.toString() ?? claims.targetUserId,
    },
    { mode: "handoff", handoffId: claims.handoffId }
  );
  return claims.returnTo;
}

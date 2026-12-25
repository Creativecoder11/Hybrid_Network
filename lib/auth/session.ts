import "server-only";
import { cookies } from "next/headers";
import { encryptSession, decryptSession, decryptSessionWithExpiry, type SessionPayload } from "@/lib/auth/jwt";
import { PREVIEW_SESSION_SECONDS, PREVIEW_SESSION_TTL } from "@/lib/auth/previewRules";

const COOKIE_NAME = "hn_session";
/**
 * While an admin previews the customer portal on the same origin, their own
 * session token is parked here so "Exit Preview" can restore it.
 */
const ADMIN_BACKUP_COOKIE = "hn_admin_session";
const REMEMBER_ME_EXPIRY = "30d";
const DEFAULT_EXPIRY = "12h";
const REMEMBER_ME_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_MS = 12 * 60 * 60 * 1000;

type CookieStore = Awaited<ReturnType<typeof cookies>>;
type CookieOptions = Parameters<CookieStore["set"]>[2];

function baseCookieOptions(): NonNullable<CookieOptions> {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  };
}

export async function createSession(
  userId: string,
  role: SessionPayload["role"],
  keepSignedIn: boolean
) {
  const expiresIn = keepSignedIn ? REMEMBER_ME_EXPIRY : DEFAULT_EXPIRY;
  const token = await encryptSession({ userId, role }, expiresIn);
  const cookieStore = await cookies();

  const options = baseCookieOptions();

  if (keepSignedIn) {
    options.expires = new Date(Date.now() + REMEMBER_ME_MS);
  } else {
    // Session cookie (cleared when browser closes), but cap the JWT itself
    // at DEFAULT_MS so a long-lived browser session can't outlive intent.
    options.maxAge = DEFAULT_MS / 1000;
  }

  cookieStore.set(COOKIE_NAME, token, options);
  // A fresh sign-in ends any half-finished preview.
  cookieStore.delete(ADMIN_BACKUP_COOKIE);
}

export async function getSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  return decryptSession(token);
}

export async function deleteSession() {
  const cookieStore = await cookies();
  cookieStore.delete(COOKIE_NAME);
  cookieStore.delete(ADMIN_BACKUP_COOKIE);
}

// ----- Admin "Preview as Customer" ------------------------------------------

/** Replaces the session with a 2-hour read-only preview of a customer login. */
export async function createPreviewSession(targetUserId: string, adminId: string, returnTo: string) {
  const token = await encryptSession(
    { userId: targetUserId, role: "CUSTOMER", impersonatedBy: adminId, readOnly: true, returnTo },
    PREVIEW_SESSION_TTL
  );
  const cookieStore = await cookies();
  cookieStore.set(COOKIE_NAME, token, { ...baseCookieOptions(), maxAge: PREVIEW_SESSION_SECONDS });
}

/** Parks the current (admin) session token so the preview can be undone. */
export async function backUpCurrentSession(): Promise<boolean> {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return false;
  cookieStore.set(ADMIN_BACKUP_COOKIE, token, { ...baseCookieOptions(), maxAge: PREVIEW_SESSION_SECONDS });
  return true;
}

/** The parked admin session, if it is still a valid, non-preview session. */
export async function readSessionBackup(): Promise<{ token: string; session: SessionPayload; expiresAt: Date | null } | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_BACKUP_COOKIE)?.value;
  const decoded = await decryptSessionWithExpiry(token);
  if (!token || !decoded || decoded.session.impersonatedBy) return null;
  return { token, ...decoded };
}

/** Puts a previously parked admin session token back, keeping its original expiry. */
export async function restoreSessionToken(token: string, expiresAt: Date | null) {
  const cookieStore = await cookies();
  const options = baseCookieOptions();
  if (expiresAt) options.expires = expiresAt;
  else options.maxAge = DEFAULT_MS / 1000;
  cookieStore.set(COOKIE_NAME, token, options);
  cookieStore.delete(ADMIN_BACKUP_COOKIE);
}

export async function clearSessionBackup() {
  const cookieStore = await cookies();
  cookieStore.delete(ADMIN_BACKUP_COOKIE);
}

export const SESSION_COOKIE_NAME = COOKIE_NAME;
export const ADMIN_BACKUP_COOKIE_NAME = ADMIN_BACKUP_COOKIE;

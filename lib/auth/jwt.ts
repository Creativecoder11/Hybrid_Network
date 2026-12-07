import "server-only";
import { SignJWT, jwtVerify } from "jose";
import type { UserRole } from "@/models/User";
import { HANDOFF_TTL, isObjectIdString, isSafeAdminReturnTo } from "@/lib/auth/previewRules";

const secretKey = process.env.JWT_SECRET;
if (!secretKey) {
  throw new Error("Missing JWT_SECRET environment variable");
}
const encodedKey = new TextEncoder().encode(secretKey);

export type SessionPayload = {
  userId: string;
  role: UserRole;
  /**
   * Set only on an admin "Preview as Customer" session: the admin's user id.
   * userId is then the customer login being previewed and role is CUSTOMER.
   */
  impersonatedBy?: string;
  /** Preview sessions are always read-only. */
  readOnly?: boolean;
  /** Relative /admin path "Exit Preview" returns to. */
  returnTo?: string;
};

const ROLES: readonly string[] = ["SUPER_ADMIN", "SUB_ADMIN", "CUSTOMER"];

export async function encryptSession(payload: SessionPayload, expiresIn: string): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(encodedKey);
}

/** A session token's payload plus when it expires. */
export async function decryptSessionWithExpiry(
  token: string | undefined
): Promise<{ session: SessionPayload; expiresAt: Date | null } | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, encodedKey, { algorithms: ["HS256"] });
    // Handoff tokens are signed with the same key: never accept one as a session.
    if (payload.purpose !== undefined || payload.aud !== undefined) return null;
    if (typeof payload.userId !== "string" || typeof payload.role !== "string" || !ROLES.includes(payload.role)) {
      return null;
    }
    const session: SessionPayload = { userId: payload.userId, role: payload.role as UserRole };

    if (payload.impersonatedBy !== undefined) {
      // A preview session must be complete and well-formed, or it isn't a session at all.
      if (
        !isObjectIdString(payload.impersonatedBy) ||
        payload.role !== "CUSTOMER" ||
        payload.readOnly !== true ||
        !isSafeAdminReturnTo(payload.returnTo)
      ) {
        return null;
      }
      session.impersonatedBy = payload.impersonatedBy;
      session.readOnly = true;
      session.returnTo = payload.returnTo;
    }

    return { session, expiresAt: typeof payload.exp === "number" ? new Date(payload.exp * 1000) : null };
  } catch {
    return null;
  }
}

export async function decryptSession(token: string | undefined): Promise<SessionPayload | null> {
  return (await decryptSessionWithExpiry(token))?.session ?? null;
}

// ----- Cross-domain preview handoff -----------------------------------------
//
// In a subdomain-split deployment the admin and customer portals can't share a
// cookie, so starting and ending a preview passes a short-lived, single-use
// signed token in the URL instead. Its claims differ from a session's (sub /
// adm / rt, a purpose and an audience), so one can never be used as the other.

export type HandoffPurpose = "impersonate" | "impersonate-exit";

const HANDOFF_AUDIENCE = "hn-portal-preview";

export type HandoffClaims = {
  /** Customer login being previewed. */
  targetUserId: string;
  /** Admin who started the preview. */
  adminId: string;
  returnTo: string;
};

export async function signHandoffToken(
  purpose: HandoffPurpose,
  claims: HandoffClaims,
  expiresIn: string = HANDOFF_TTL
): Promise<string> {
  return new SignJWT({ purpose, adm: claims.adminId, rt: claims.returnTo })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.targetUserId)
    .setAudience(HANDOFF_AUDIENCE)
    .setJti(globalThis.crypto.randomUUID())
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(encodedKey);
}

/** The handoff's claims plus its unique id (jti), or null if invalid, expired or for another purpose. */
export async function verifyHandoffToken(
  token: string | null | undefined,
  purpose: HandoffPurpose
): Promise<(HandoffClaims & { handoffId: string }) | null> {
  if (!token || token.length > 2000) return null;
  try {
    const { payload } = await jwtVerify(token, encodedKey, { algorithms: ["HS256"], audience: HANDOFF_AUDIENCE });
    if (payload.purpose !== purpose) return null;
    if (!isObjectIdString(payload.sub) || !isObjectIdString(payload.adm)) return null;
    if (!isSafeAdminReturnTo(payload.rt) || typeof payload.jti !== "string" || !payload.jti) return null;
    return { targetUserId: payload.sub, adminId: payload.adm, returnTo: payload.rt, handoffId: payload.jti };
  } catch {
    return null;
  }
}

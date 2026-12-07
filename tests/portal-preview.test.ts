import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decryptSession,
  encryptSession,
  signHandoffToken,
  verifyHandoffToken,
  type SessionPayload,
} from "@/lib/auth/jwt";
import {
  PREVIEW_READ_ONLY_ERROR,
  isSafeAdminReturnTo,
  previewReadOnlyError,
  previewTargetError,
  safeAdminReturnTo,
} from "@/lib/auth/previewRules";

const ADMIN_ID = "65f000000000000000000001";
const CUSTOMER_ID = "65f000000000000000000002";
const PORTAL_USER_ID = "65f000000000000000000003";
const OTHER_PROFILE_ID = "65f000000000000000000004";
const RETURN_TO = `/admin/customers/${CUSTOMER_ID}`;

const previewPayload: SessionPayload = {
  userId: CUSTOMER_ID,
  role: "CUSTOMER",
  impersonatedBy: ADMIN_ID,
  readOnly: true,
  returnTo: RETURN_TO,
};

test("returnTo only allows plain relative /admin paths (no open redirect)", () => {
  for (const ok of ["/admin", "/admin/", "/admin/customers", RETURN_TO]) {
    assert.equal(isSafeAdminReturnTo(ok), true, ok);
  }
  for (const bad of [
    "https://evil.example.com/admin",
    "//evil.example.com/admin",
    "/\\evil.example.com",
    "/admin/../portal",
    "/admin/./x",
    "/admin//evil.example.com",
    "/admin/customers?next=https://evil.example.com",
    "/admin/customers#x",
    "/portal",
    "/administrator",
    "admin/customers",
    "",
    null,
    42,
  ]) {
    assert.equal(isSafeAdminReturnTo(bad), false, String(bad));
  }
  assert.equal(safeAdminReturnTo("//evil.example.com"), "/admin/customers", "unsafe values fall back");
});

test("a preview session round-trips with its impersonation fields", async () => {
  const token = await encryptSession(previewPayload, "2h");
  assert.deepEqual(await decryptSession(token), previewPayload);
  const plain = await decryptSession(await encryptSession({ userId: ADMIN_ID, role: "SUPER_ADMIN" }, "12h"));
  assert.deepEqual(plain, { userId: ADMIN_ID, role: "SUPER_ADMIN" }, "ordinary sessions carry no preview fields");
});

test("malformed preview sessions are rejected outright", async () => {
  const forged = (p: Record<string, unknown>) => encryptSession(p as SessionPayload, "2h");
  // Impersonating an admin role, a bad admin id, not read-only, or an unsafe returnTo: all invalid.
  assert.equal(await decryptSession(await forged({ ...previewPayload, role: "SUPER_ADMIN" })), null);
  assert.equal(await decryptSession(await forged({ ...previewPayload, impersonatedBy: "not-an-id" })), null);
  assert.equal(await decryptSession(await forged({ ...previewPayload, readOnly: false })), null);
  assert.equal(await decryptSession(await forged({ ...previewPayload, returnTo: "https://evil.example.com" })), null);
  assert.equal(await decryptSession(await forged({ ...previewPayload, role: "OWNER" })), null, "unknown roles are rejected");
});

test("handoff tokens carry the preview claims and are tied to their purpose", async () => {
  const claims = { targetUserId: CUSTOMER_ID, adminId: ADMIN_ID, returnTo: RETURN_TO };
  const start = await signHandoffToken("impersonate", claims);
  const verified = await verifyHandoffToken(start, "impersonate");
  assert.ok(verified);
  assert.equal(verified.targetUserId, CUSTOMER_ID);
  assert.equal(verified.adminId, ADMIN_ID);
  assert.equal(verified.returnTo, RETURN_TO);
  assert.ok(verified.handoffId, "every handoff has a unique id for single use");

  const other = await verifyHandoffToken(await signHandoffToken("impersonate", claims), "impersonate");
  assert.notEqual(other?.handoffId, verified.handoffId);

  assert.equal(await verifyHandoffToken(start, "impersonate-exit"), null, "a start token can't end a preview");
  const exit = await signHandoffToken("impersonate-exit", claims);
  assert.equal(await verifyHandoffToken(exit, "impersonate"), null, "an exit token can't start one");
  assert.ok(await verifyHandoffToken(exit, "impersonate-exit"));
});

test("handoff and session tokens can never stand in for each other", async () => {
  const handoff = await signHandoffToken("impersonate", { targetUserId: CUSTOMER_ID, adminId: ADMIN_ID, returnTo: RETURN_TO });
  assert.equal(await decryptSession(handoff), null, "a handoff token is not a session");
  const session = await encryptSession(previewPayload, "2h");
  assert.equal(await verifyHandoffToken(session, "impersonate"), null, "a session is not a handoff token");
});

test("expired, tampered or malformed handoff tokens are rejected", async () => {
  const claims = { targetUserId: CUSTOMER_ID, adminId: ADMIN_ID, returnTo: RETURN_TO };
  const expired = await signHandoffToken("impersonate", claims, "-1m");
  assert.equal(await verifyHandoffToken(expired, "impersonate"), null);

  const good = await signHandoffToken("impersonate", claims);
  const [header, payload, signature] = good.split(".");
  // Change the signature's first character (fully significant, unlike the last one's padding bits).
  const tampered = `${header}.${payload}.${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`;
  assert.equal(await verifyHandoffToken(tampered, "impersonate"), null);
  assert.equal(await verifyHandoffToken(null, "impersonate"), null);
  assert.equal(await verifyHandoffToken("not.a.token", "impersonate"), null);

  const badReturn = await signHandoffToken("impersonate", { ...claims, returnTo: "//evil.example.com" });
  assert.equal(await verifyHandoffToken(badReturn, "impersonate"), null, "returnTo is checked on the way in too");
});

test("only active customer logins of the profile can be previewed", () => {
  const profile = { role: "CUSTOMER", status: "ACTIVE", customerProfile: null };
  const self = { id: CUSTOMER_ID, role: "CUSTOMER", status: "ACTIVE", customerProfile: null };
  assert.equal(previewTargetError(CUSTOMER_ID, profile, self), null);
  assert.equal(
    previewTargetError(CUSTOMER_ID, { ...profile, status: "INVITED" }, { ...self, status: "INVITED" }),
    null,
    "invited customers can be previewed before they set a password"
  );
  assert.equal(
    previewTargetError(CUSTOMER_ID, profile, { id: PORTAL_USER_ID, role: "CUSTOMER", status: "ACTIVE", customerProfile: CUSTOMER_ID }),
    null,
    "an additional portal user of the profile"
  );

  assert.match(previewTargetError(CUSTOMER_ID, { ...profile, role: "SUPER_ADMIN" }, self) ?? "", /not found/);
  assert.match(
    previewTargetError(CUSTOMER_ID, profile, { id: ADMIN_ID, role: "SUB_ADMIN", status: "ACTIVE", customerProfile: null }) ?? "",
    /Only customer/,
    "admins are never previewed"
  );
  assert.match(
    previewTargetError(CUSTOMER_ID, profile, { id: OTHER_PROFILE_ID, role: "CUSTOMER", status: "ACTIVE", customerProfile: null }) ?? "",
    /another customer/,
    "another customer's main login"
  );
  assert.match(
    previewTargetError(CUSTOMER_ID, profile, { id: PORTAL_USER_ID, role: "CUSTOMER", status: "ACTIVE", customerProfile: OTHER_PROFILE_ID }) ?? "",
    /another customer/
  );
  assert.match(previewTargetError(CUSTOMER_ID, { ...profile, status: "SUSPENDED" }, self) ?? "", /suspended/);
  assert.match(previewTargetError(CUSTOMER_ID, profile, { ...self, id: PORTAL_USER_ID, customerProfile: CUSTOMER_ID, status: "SUSPENDED" }) ?? "", /suspended/);
  assert.match(previewTargetError(CUSTOMER_ID, null, self) ?? "", /not found/);
});

test("customer mutations are refused while previewing", () => {
  const previewing = { impersonation: { adminId: ADMIN_ID, adminName: "Ops", readOnly: true, returnTo: RETURN_TO } };
  assert.deepEqual(previewReadOnlyError(previewing), { error: PREVIEW_READ_ONLY_ERROR });
  assert.equal(previewReadOnlyError({ impersonation: null }), null);
  assert.equal(previewReadOnlyError(null), null);
});

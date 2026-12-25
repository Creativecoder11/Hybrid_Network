import { test } from "node:test";
import assert from "node:assert/strict";
import { collectAccountEmails } from "@/lib/accounts/recipients";
import { customerAccountSchema } from "@/lib/validations/account";

const ACCOUNT_A = "65f0000000000000000000a1";
const ACCOUNT_B = "65f0000000000000000000b2";
const CUSTOMER = "65f000000000000000000001";

test("collectAccountEmails includes authorized portal users and account alertEmails, deduplicated", () => {
  const emails = collectAccountEmails({
    accountId: ACCOUNT_A,
    users: [
      { email: "primary@ship.com", status: "ACTIVE", accountAccessAll: true, accountAccess: [] },
      { email: "ops-a@ship.com", status: "ACTIVE", accountAccessAll: false, accountAccess: [ACCOUNT_A] },
      { email: "ops-b@ship.com", status: "ACTIVE", accountAccessAll: false, accountAccess: [ACCOUNT_B] },
      { email: "suspended@ship.com", status: "SUSPENDED", accountAccessAll: true, accountAccess: [] },
      { email: "invited@ship.com", status: "INVITED", accountAccessAll: false, accountAccess: [ACCOUNT_A] },
    ],
    alertEmails: ["ALERTS@ship.com", "primary@ship.com", "billing@ship.com"],
  });

  assert.deepEqual(emails, [
    "primary@ship.com",
    "ops-a@ship.com",
    "invited@ship.com",
    "alerts@ship.com",
    "billing@ship.com",
  ]);
});

test("customerAccountSchema validates alertEmails", () => {
  const ok = customerAccountSchema.safeParse({
    customerId: CUSTOMER,
    accountNumber: "HBN0712",
    alertEmails: ["Ops@Ship.com", "alerts@ship.com"],
  });
  assert.equal(ok.success, true);
  if (ok.success) {
    assert.deepEqual(ok.data.alertEmails, ["ops@ship.com", "alerts@ship.com"]);
  }

  const bad = customerAccountSchema.safeParse({
    customerId: CUSTOMER,
    accountNumber: "HBN0712",
    alertEmails: ["not-an-email"],
  });
  assert.equal(bad.success, false);
});

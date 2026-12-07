import { test } from "node:test";
import assert from "node:assert/strict";
import { readPlanRows } from "@/lib/validations/account";
import { createCustomerSchema, updateCustomerSchema } from "@/lib/validations/customer";

const PLAN_A = "65f0000000000000000000a1";
const PLAN_B = "65f0000000000000000000b2";
const SUB_1 = "65f000000000000000000051";

/** FormData as AccountPlansEditor posts it: one set of planRow* fields per row. */
function planForm(rows: { subscriptionId?: string; planId: string; staticIp?: string; kits?: string }[]) {
  const fd = new FormData();
  fd.set("plansSubmitted", "1");
  for (const r of rows) {
    fd.append("planRowSubscriptionId", r.subscriptionId ?? "");
    fd.append("planRowPlanId", r.planId);
    fd.append("planRowStaticIp", r.staticIp ?? "");
    fd.append("planRowKits", r.kits ?? "");
  }
  return fd;
}

const customerBase = {
  name: "Pacific Shipping",
  email: "ops@example.com",
  phone: "+61 400 000 000",
  accountType: "BUSINESS_ENTERPRISE",
  accountNumbers: ["10001"],
  starlinkVesselIds: ["019ff593-6557-785c-ac33-36d11b7f301c"],
};

test("plan rows are read in order, with kits split and blanks kept for validation", () => {
  const rows = readPlanRows(
    planForm([
      { subscriptionId: SUB_1, planId: PLAN_A, staticIp: " 10.0.0.1 ", kits: "KIT1\nKIT2" },
      { planId: PLAN_B },
      { planId: "" },
    ])
  );
  assert.deepEqual(rows, [
    { subscriptionId: SUB_1, planId: PLAN_A, staticIp: "10.0.0.1", kits: ["KIT1", "KIT2"] },
    { subscriptionId: "", planId: PLAN_B, staticIp: "", kits: [] },
    { subscriptionId: "", planId: "", staticIp: "", kits: [] },
  ]);
  assert.deepEqual(readPlanRows(new FormData()), [], "no rows posted");
});

test("a new customer needs at least one plan, and can have several", () => {
  const none = createCustomerSchema.safeParse({ ...customerBase, plans: [] });
  assert.equal(none.success, false);
  assert.match(none.error?.issues[0]?.message ?? "", /at least one service plan/);

  const several = createCustomerSchema.safeParse({
    ...customerBase,
    plans: readPlanRows(planForm([{ planId: PLAN_A }, { planId: PLAN_B, kits: "KIT2" }, { planId: PLAN_A }])),
  });
  assert.ok(several.success);
  assert.equal(several.data.plans.length, 3, "the same plan may be added twice (e.g. one per kit)");
});

test("an empty plan row is refused with a clear message", () => {
  const parsed = createCustomerSchema.safeParse({ ...customerBase, plans: readPlanRows(planForm([{ planId: PLAN_A }, { planId: "" }])) });
  assert.equal(parsed.success, false);
  assert.match(parsed.error?.issues[0]?.message ?? "", /Choose a plan for every row/);

  const forged = createCustomerSchema.safeParse({ ...customerBase, plans: [{ planId: "not-an-id", subscriptionId: "", staticIp: "", kits: [] }] });
  assert.equal(forged.success, false, "plan ids must be object ids");
});

test("editing a customer may leave the plans alone or remove them all", () => {
  const untouched = updateCustomerSchema.safeParse({ ...customerBase, id: "x" });
  assert.ok(untouched.success);
  assert.equal(untouched.data.plansSubmitted, false, "no plan list posted: the first account's plans are left alone");

  const cleared = updateCustomerSchema.safeParse({ ...customerBase, id: "x", plansSubmitted: true, plans: [] });
  assert.ok(cleared.success, "removing every plan is allowed on edit, as in the Accounts tab");
});

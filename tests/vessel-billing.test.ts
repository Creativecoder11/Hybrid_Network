import { afterEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { Subscription } from "@/models/Subscription";
import { ActivityLog } from "@/models/ActivityLog";
import { setVesselPlan } from "@/lib/accounts/vesselPlans";
import { ADJUSTMENT_DESCRIPTION, applySubtotalOverride, computeInvoiceLineItems, type VesselBillingInput } from "@/lib/billing/calc";
import { invoiceVesselHeadline, summarizeInvoiceVessels } from "@/lib/billing/vesselLines";
import { aggregateAccountPeriod, aggregateByPeriod, effectiveDataBytes, resolveVesselUsage, type UsageRow } from "@/lib/usage/aggregate";
import { billableBytes, cycleMatchesPeriod } from "@/lib/usage/sync";
import { createInvoiceSchema, resolveManualOverride } from "@/lib/validations/invoice";
import { createCustomerSchema } from "@/lib/validations/customer";
import { customerAccountSchema } from "@/lib/validations/account";

const GB = 1_000_000_000;
const CUSTOMER = "65f000000000000000000001";
const ACCOUNT = "65f000000000000000000002";
const PLAN_A = "65f00000000000000000000a";
const PLAN_B = "65f00000000000000000000b";

afterEach(() => mock.restoreAll());

// ---------- plan assignment ----------

type FakeSub = { _id: string; vesselId?: string; plan: string; status: string; staticIp: string; endDate: Date | null; customerAccount: string };

/** Replaces the Subscription / ActivityLog calls setVesselPlan makes with an in-memory list. */
function fakeStore() {
  const subs: FakeSub[] = [];
  const logs: { action: string; meta: Record<string, unknown> }[] = [];
  mock.method(Subscription, "findOne", async (q: { vesselId: string }) => {
    const s = subs.find((x) => x.vesselId === q.vesselId && x.status === "ACTIVE");
    if (!s) return null;
    // A copy, like a loaded document: later updateOne calls don't change it.
    const doc = { ...s, save: async () => void Object.assign(s, { staticIp: doc.staticIp }) };
    return doc;
  });
  mock.method(Subscription, "updateOne", async (q: { _id: string }, u: { $set: Partial<FakeSub> }) => {
    Object.assign(subs.find((x) => x._id === q._id)!, u.$set);
  });
  mock.method(Subscription, "updateMany", async (q: { customerAccount: string }, u: { $set: Partial<FakeSub> }) => {
    for (const s of subs) if (s.customerAccount === q.customerAccount && s.status === "ACTIVE" && !s.vesselId) Object.assign(s, u.$set);
  });
  mock.method(Subscription, "create", async (doc: Omit<FakeSub, "_id" | "endDate">) => {
    subs.push({ ...doc, endDate: null, _id: `sub-${subs.length + 1}` });
  });
  mock.method(ActivityLog, "create", async (doc: (typeof logs)[number]) => {
    logs.push(doc);
  });
  return { subs, logs };
}

const assign = (vesselId: string, planId: string | null, staticIp = "") =>
  setVesselPlan({ customerId: CUSTOMER, accountId: ACCOUNT, vesselId, planId, staticIp, actorId: CUSTOMER });

test("vessels of the same account hold different plans, and changing one leaves the other alone", async () => {
  const { subs, logs } = fakeStore();
  await assign("v1", PLAN_A);
  await assign("v2", PLAN_B);
  await assign("v1", PLAN_B);

  const active = subs.filter((s) => s.status === "ACTIVE");
  assert.deepEqual(active.map((s) => [s.vesselId, s.plan]).sort(), [["v1", PLAN_B], ["v2", PLAN_B]]);
  const ended = subs.filter((s) => s.status === "CANCELLED");
  assert.equal(ended.length, 1);
  assert.equal(ended[0].plan, PLAN_A);
  assert.ok(ended[0].endDate instanceof Date, "the previous subscription gets an end date");

  const last = logs.at(-1)!;
  assert.equal(last.action, "PLAN_CHANGED");
  assert.deepEqual(last.meta, { vesselId: "v1", vesselName: "", from: PLAN_A, to: PLAN_B });
});

test("saving the same plan only updates the static IP; removing the plan ends it", async () => {
  const { subs, logs } = fakeStore();
  await assign("v1", PLAN_A);
  assert.equal(await assign("v1", PLAN_A, "10.0.0.1"), false);
  assert.equal(subs.length, 1);
  assert.equal(subs[0].staticIp, "10.0.0.1");
  assert.equal(logs.length, 1, "an unchanged plan is not logged as a change");

  assert.equal(await assign("v1", null), true);
  assert.equal(subs[0].status, "CANCELLED");
});

test("assigning a vessel plan supersedes an account-level plan from before vessels", async () => {
  const { subs } = fakeStore();
  subs.push({ _id: "legacy", plan: PLAN_A, status: "ACTIVE", staticIp: "", endDate: null, customerAccount: ACCOUNT });
  await assign("v1", PLAN_A);
  assert.equal(subs.find((s) => s._id === "legacy")!.status, "CANCELLED");
});

test("the vessel keeps its plan when the new subscription can't be saved", async () => {
  const { subs } = fakeStore();
  await assign("v1", PLAN_A);
  mock.method(Subscription, "create", async () => {
    throw new Error("write failed");
  });
  await assert.rejects(assign("v1", PLAN_B), /write failed/);
  assert.equal(subs[0].status, "ACTIVE");
  assert.equal(subs[0].endDate, null);
});

test("subscriptions require a vessel and allow one ACTIVE plan per vessel", () => {
  const err = new Subscription({ customer: CUSTOMER, plan: PLAN_A }).validateSync();
  assert.ok(err?.errors.vesselId);
  const unique = Subscription.schema.indexes().find(([, o]) => o?.unique);
  assert.deepEqual(unique?.[0], { vesselId: 1 });
  assert.equal((unique?.[1].partialFilterExpression as { status: string }).status, "ACTIVE");
});

test("forms: no plan on the customer, one plan per vessel on the account", () => {
  assert.ok(!("planId" in createCustomerSchema.shape));
  const customerBase = {
    name: "Jane Doe",
    email: "jane@example.com",
    phone: "0400000000",
    accountType: "BUSINESS_ENTERPRISE" as const,
    nidTradeLicense: "NID-123",
    accountNumbers: ["10001"],
  };
  assert.equal(
    createCustomerSchema.safeParse({
      ...customerBase,
      vessels: [
        { vesselId: "v1", planId: PLAN_A, staticIp: "1.2.3.4" },
        { vesselId: "v2", planId: PLAN_B },
      ],
    }).success,
    true
  );
  assert.equal(
    createCustomerSchema.safeParse({
      ...customerBase,
      vessels: [{ vesselId: "v1", planId: PLAN_A }, { vesselId: "v1", planId: PLAN_B }],
    }).success,
    false
  );
  const base = { customerId: CUSTOMER, accountNumber: "10001" };
  const ok = customerAccountSchema.safeParse({ ...base, vessels: [{ vesselId: "v1", planId: PLAN_A }, { vesselId: "v2", planId: PLAN_B }] });
  assert.equal(ok.success, true);
  assert.equal(customerAccountSchema.safeParse({ ...base, vessels: [{ vesselId: "v1" }, { vesselId: "v1" }] }).success, false);
  assert.equal(customerAccountSchema.safeParse({ ...base, vessels: [{ vesselId: "", planId: PLAN_A }] }).success, false);
});

// ---------- usage ----------

const row = (o: Partial<UsageRow>): UsageRow => ({ customerAccount: "a1", vesselId: "v1", periodMonth: "202611", ...o });

test("account usage is the sum of its vessels, customer usage the sum of its accounts, per month", () => {
  const rows = [
    row({ vesselId: "v1", volumeDataBytes: 10 * GB, volumeMin: 5 }),
    row({ vesselId: "v2", slashDataBytes: 20 * GB, volumeMin: 7 }),
    row({ customerAccount: "a2", vesselId: "v3", volumeDataBytes: 4 * GB }),
    row({ vesselId: "v1", periodMonth: "202610", volumeDataBytes: 1 * GB }),
  ];
  assert.equal(aggregateAccountPeriod(rows.slice(0, 2)).volumeDataBytes, 30 * GB);
  const byPeriod = aggregateByPeriod(rows);
  assert.equal(byPeriod.get("202611")!.volumeDataBytes, 34 * GB);
  assert.equal(byPeriod.get("202611")!.volumeMin, 12);
  assert.equal(byPeriod.get("202610")!.volumeDataBytes, 1 * GB);
});

test("account-level CDR usage is not added on top of the vessels' usage", () => {
  const vessels = [row({ vesselId: "v1", slashDataBytes: 10 * GB }), row({ vesselId: "v2", slashDataBytes: 20 * GB })];
  assert.equal(aggregateAccountPeriod([...vessels, row({ vesselId: "", volumeDataBytes: 28 * GB })]).volumeDataBytes, 30 * GB);
  const more = aggregateAccountPeriod([...vessels, row({ vesselId: undefined, volumeDataBytes: 35 * GB, volumeMin: 9 })]);
  assert.equal(more.volumeDataBytes, 35 * GB);
  assert.equal(more.volumeMin, 9, "voice, which SLASH doesn't report, is kept");
});

test("data source precedence: manual (even 0), then CDR volume, then SLASH", () => {
  assert.equal(effectiveDataBytes(row({ slashDataBytes: 5 })), 5);
  assert.equal(effectiveDataBytes(row({ volumeDataBytes: 0, slashDataBytes: 5 })), 5, "a price-only CDR import doesn't zero the data");
  assert.equal(effectiveDataBytes(row({ volumeDataBytes: 3, slashDataBytes: 5 })), 3);
  assert.equal(effectiveDataBytes(row({ volumeDataBytes: 0, slashDataBytes: 5, dataOverridden: true })), 0);
});

test("account-level usage counts as a vessel's own only when it is the only vessel", () => {
  const account = [row({ vesselId: "", volumeDataBytes: 60 * GB })];
  assert.equal(resolveVesselUsage(account, "v1", ["v1"])!.volumeDataBytes, 60 * GB);
  assert.equal(resolveVesselUsage(account, "v1", ["v1", "v2"]), null);
  const formerVessel = [...account, row({ vesselId: "gone", volumeDataBytes: 1 })];
  assert.equal(resolveVesselUsage(formerVessel, "v1", ["v1"]), null, "a vessel since unlinked may have produced it");
});

test("SLASH: non-billable data is left out, and a cycle is used only if it is the calendar month", () => {
  assert.equal(billableBytes({ priorityGB: 10, standardGB: 2.5 }), 12.5 * GB);
  assert.equal(cycleMatchesPeriod({ billingCycleStart: "2026-11-01T00:00:00Z", billingCycleEnd: "2026-12-01T00:00:00Z" }, "202611"), true);
  assert.equal(cycleMatchesPeriod({ billingCycleStart: "2026-11-15T00:00:00Z", billingCycleEnd: "2026-12-15T00:00:00Z" }, "202611"), false);
  assert.equal(cycleMatchesPeriod({ billingCycleStart: "2026-12-01T00:00:00Z", billingCycleEnd: "2027-01-01T00:00:00Z" }, "202612"), true);
});

// ---------- billing ----------

function vessel(o: Partial<VesselBillingInput>): VesselBillingInput {
  return {
    vesselId: "v1",
    vesselName: "MV One",
    planId: PLAN_A,
    planName: "Maritime 50",
    monthlyPrice: 250,
    dataAllowanceGB: 50,
    voiceMinutes: null,
    overageRatePerGB: 2,
    overageRatePerMin: 0,
    usedDataBytes: 0,
    usedVoiceMin: 0,
    ...o,
  };
}

test("within the allowance (or exactly at it) only the monthly fee is charged", () => {
  for (const used of [0, 49.9, 50]) {
    const { lineItems, subtotal } = computeInvoiceLineItems({ vessels: [vessel({ usedDataBytes: used * GB })] });
    assert.equal(lineItems.length, 1);
    assert.equal(subtotal, 250);
  }
});

test("data and voice overage are charged per vessel and labelled with vessel and plan", () => {
  const { lineItems, subtotal } = computeInvoiceLineItems({
    vessels: [vessel({ usedDataBytes: 62.5 * GB, voiceMinutes: 100, overageRatePerMin: 0.1, usedVoiceMin: 130 })],
  });
  assert.deepEqual(lineItems.map((l) => l.amount), [250, 25, 3]);
  assert.equal(subtotal, 278);
  assert.equal(lineItems[1].description, "MV One — Maritime 50 — Data Overage (12.50 GB over 50 GB allowance)");
  for (const l of lineItems) {
    assert.equal(l.vesselId, "v1");
    assert.equal(l.planId, PLAN_A);
    assert.equal(l.usageGB, 62.5);
  }
});

test("each vessel is billed on its own plan: one vessel's spare allowance doesn't cover another", () => {
  const { lineItems, vessels, subtotal } = computeInvoiceLineItems({
    vessels: [
      vessel({ usedDataBytes: 60 * GB }),
      vessel({ vesselId: "v2", vesselName: "", planId: PLAN_B, planName: "Maritime 200", monthlyPrice: 600, dataAllowanceGB: 200, usedDataBytes: 10 * GB }),
      vessel({ vesselId: "v3", vesselName: "MV Three", planName: "Unlimited", monthlyPrice: 900, dataAllowanceGB: null, usedDataBytes: 5000 * GB }),
    ],
  });
  assert.deepEqual(vessels.map((v) => v.subtotal), [270, 600, 900]);
  assert.equal(subtotal, 1770);
  assert.ok(lineItems.some((l) => l.description.startsWith("v2 — Maritime 200")), "an unnamed vessel is labelled with its id");

  assert.deepEqual(
    summarizeInvoiceVessels(lineItems).map((v) => [v.vesselName, v.planName, v.usageGB, v.amount]),
    [["MV One", "Maritime 50", 60, 270], ["v2", "Maritime 200", 10, 600], ["MV Three", "Unlimited", 5000, 900]]
  );
  assert.deepEqual(invoiceVesselHeadline(lineItems), { planName: "Maritime 50 +2", usageGB: 5070 });
  assert.equal(invoiceVesselHeadline([{ description: "CDR Charge", amount: 5 }]), null);
});

const form = {
  customerId: CUSTOMER,
  customerAccountId: ACCOUNT,
  periodMonth: "202611",
  dueDate: "2026-12-14",
};

test("an amount is applied only when the override is switched on", () => {
  // The old form always posted a pre-filled `amount`, which skipped overage.
  const plain = createInvoiceSchema.parse({ ...form, amount: "250", overrideAmount: "250" });
  assert.equal(resolveManualOverride(plain), null);
  const vessels = [vessel({ usedDataBytes: 60 * GB })];
  assert.equal(computeInvoiceLineItems({ vessels, override: resolveManualOverride(plain) }).subtotal, 270);

  const explicit = createInvoiceSchema.parse({ ...form, manualOverride: true, overrideAmount: "0" });
  assert.equal(resolveManualOverride(explicit), 0, "an explicit zero is a valid override");
  assert.equal(createInvoiceSchema.safeParse({ ...form, manualOverride: true }).success, false);
  assert.equal(createInvoiceSchema.safeParse({ ...form, periodMonth: "202613" }).success, false);
});

test("an override keeps the itemized charges and books the difference", () => {
  const vessels = [vessel({ usedDataBytes: 60 * GB })];
  const result = computeInvoiceLineItems({ vessels, override: 200 });
  assert.equal(result.subtotal, 200);
  assert.equal(result.calculatedSubtotal, 270);
  assert.deepEqual(result.lineItems.map((l) => l.amount), [250, 20, -70]);
  assert.equal(result.lineItems[2].description, ADJUSTMENT_DESCRIPTION);

  const again = applySubtotalOverride(result.lineItems, 300);
  assert.deepEqual(again.map((l) => l.amount), [250, 20, 30], "a second edit replaces the first adjustment");
  assert.equal(applySubtotalOverride(again, 270).length, 2);

  const single = computeInvoiceLineItems({ vessels: [vessel({})], override: 199.99 });
  assert.deepEqual(single.lineItems.map((l) => [l.vesselId, l.amount]), [["v1", 199.99]]);
});

test("tests never open a database connection", () => {
  assert.equal(mongoose.connection.readyState, 0);
});

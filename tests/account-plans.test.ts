import { test } from "node:test";
import assert from "node:assert/strict";
import { diffAccountPlans, joinPlanNames, normalizePlanKits } from "@/lib/plans/accountPlans";
import { billLinesForAmount, planLineItems, plansMonthlyTotal, type BillablePlan } from "@/lib/billing/planLines";

const KITS = ["KIT1", "KIT2", "KIT3"];

test("plan kits are kept to the account's kits; none or all picked means every kit", () => {
  assert.deepEqual(normalizePlanKits(["KIT1", "KIT9"], KITS), ["KIT1"], "kits not on the account are dropped");
  assert.deepEqual(normalizePlanKits([], KITS), []);
  assert.deepEqual(normalizePlanKits(["KIT3", "KIT1", "KIT2"], KITS), [], "all kits picked is stored as 'every kit'");
  assert.deepEqual(normalizePlanKits(["KIT2", "KIT2"], KITS), ["KIT2"], "duplicates collapse");
});

test("syncing plans creates new entries, updates changed ones and ends removed ones", () => {
  const active = [
    { id: "s1", planId: "pA", staticIp: "", kits: [] },
    { id: "s2", planId: "pB", staticIp: "10.0.0.1", kits: ["KIT2"] },
    { id: "s3", planId: "pC", staticIp: "", kits: [] },
  ];
  const plan = diffAccountPlans(
    active,
    [
      { subscriptionId: "s1", planId: "pA", staticIp: "", kits: [] }, // unchanged
      { subscriptionId: "s2", planId: "pD", staticIp: "10.0.0.1", kits: ["KIT2"] }, // plan changed
      { subscriptionId: "", planId: "pA", staticIp: "", kits: ["KIT3"] }, // added
    ],
    KITS
  );
  assert.deepEqual(plan.create, [{ planId: "pA", staticIp: "", kits: ["KIT3"] }]);
  assert.deepEqual(plan.update, [{ id: "s2", planId: "pD", staticIp: "10.0.0.1", kits: ["KIT2"], previousPlanId: "pB" }]);
  assert.deepEqual(plan.end, [{ id: "s3", planId: "pC" }]);
});

test("an unknown or repeated subscription id is treated as a new entry, never another account's subscription", () => {
  const active = [{ id: "s1", planId: "pA", staticIp: "", kits: [] }];
  const plan = diffAccountPlans(
    active,
    [
      { subscriptionId: "s1", planId: "pA", staticIp: "", kits: [] },
      { subscriptionId: "s1", planId: "pB", staticIp: "", kits: [] },
      { subscriptionId: "other-account-sub", planId: "pC", staticIp: "", kits: [] },
    ],
    KITS
  );
  assert.deepEqual(plan.create.map((c) => c.planId), ["pB", "pC"]);
  assert.equal(plan.update.length, 0);
  assert.equal(plan.end.length, 0);
});

test("removing every plan ends every active subscription", () => {
  const plan = diffAccountPlans([{ id: "s1", planId: "pA", staticIp: "", kits: [] }], [], KITS);
  assert.deepEqual(plan.end, [{ id: "s1", planId: "pA" }]);
});

test("plan names are joined with repeats counted", () => {
  assert.equal(joinPlanNames(["Starlink 500GB", "Voice", "Starlink 500GB"]), "Starlink 500GB ×2 + Voice");
  assert.equal(joinPlanNames(["Starlink 500GB"]), "Starlink 500GB");
});

const P500: BillablePlan = { planId: "p500", name: "Starlink 500GB", monthlyPrice: 850, additionalCost: 165, additionalCostLabel: "TAC Fee" };
const VOICE: BillablePlan = { planId: "pv", name: "Voice", monthlyPrice: 49.99, additionalCost: 0, additionalCostLabel: "" };

test("monthly total adds every plan's price and additional cost in cents", () => {
  assert.equal(plansMonthlyTotal([P500, VOICE]), 1064.99);
  assert.equal(plansMonthlyTotal([P500, P500]), 2030);
  assert.equal(plansMonthlyTotal([]), 0);
});

test("one plan keeps the original bill lines: subscription, then its fee", () => {
  assert.deepEqual(planLineItems([P500]), [
    { description: "Starlink 500GB — Monthly Subscription", quantity: 1, unit: "month", unitPrice: 850, amount: 850 },
    { description: "TAC Fee", quantity: 1, unit: "month", unitPrice: 165, amount: 165 },
  ]);
});

test("several plans get a line each; fees name their plan; repeats are grouped", () => {
  const lines = planLineItems([P500, VOICE, P500]);
  assert.deepEqual(lines, [
    { description: "Starlink 500GB — Monthly Subscription", quantity: 2, unit: "plans", unitPrice: 850, amount: 1700 },
    { description: "Starlink 500GB — TAC Fee", quantity: 2, unit: "plans", unitPrice: 165, amount: 330 },
    { description: "Voice — Monthly Subscription", quantity: 1, unit: "month", unitPrice: 49.99, amount: 49.99 },
  ]);
  const sum = lines.reduce((s, l) => s + Math.round(l.amount * 100), 0) / 100;
  assert.equal(sum, plansMonthlyTotal([P500, VOICE, P500]), "lines add up to the monthly total");
});

test("an unchanged amount is itemized; a changed amount becomes one line", () => {
  assert.equal(billLinesForAmount([P500, VOICE], 1064.99).length, 3);
  assert.deepEqual(billLinesForAmount([P500, VOICE], 1000), [
    { description: "Starlink 500GB + Voice — Monthly Subscription", quantity: 1, unit: "month", unitPrice: 1000, amount: 1000 },
  ]);
});

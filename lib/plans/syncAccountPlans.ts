import "server-only";
import type mongoose from "mongoose";
import { Subscription } from "@/models/Subscription";
import { ServicePlan } from "@/models/ServicePlan";
import { ActivityLog } from "@/models/ActivityLog";
import { diffAccountPlans, type AccountPlanEntry, type PlanSyncPlan } from "@/lib/plans/accountPlans";

// Saving an account's list of service plans, shared by the Customer Account
// form (lib/actions/accounts.ts) and the Add / Edit Customer form, which
// manages the first account's plans (lib/actions/customers.ts). Kept out of
// the "use server" files so these helpers are never callable from a browser.

export type PreparedPlanSync = { sync: PlanSyncPlan; planNames: Map<string, string> };

/**
 * Checks the submitted plan list against the account's active subscriptions
 * and works out what to change, without writing anything, so a bad row can't
 * leave the account or customer half-saved. accountId is null for an account
 * that doesn't exist yet: every entry is then a new plan.
 */
export async function preparePlanSync(
  accountId: string | null,
  entries: AccountPlanEntry[],
  accountKits: string[]
): Promise<PreparedPlanSync | { error: string }> {
  const active = accountId
    ? await Subscription.find({ customerAccount: accountId, status: "ACTIVE" }).sort({ createdAt: 1 }).lean()
    : [];
  const activeRows = active.map((s) => ({
    id: s._id.toString(),
    planId: s.plan.toString(),
    staticIp: s.staticIp ?? "",
    kits: s.terminalIds ?? [],
  }));

  const planIds = Array.from(new Set([...entries.map((e) => e.planId), ...activeRows.map((s) => s.planId)]));
  const plans = await ServicePlan.find({ _id: { $in: planIds } }).select("name currency isActive").lean();
  const planById = new Map(plans.map((p) => [p._id.toString(), p]));

  const missing = entries.find((e) => !planById.has(e.planId));
  if (missing) return { error: "One of the chosen plans no longer exists. Reload the page and try again." };

  // One bill covers every plan on the account, so they must share a currency.
  const currencies = new Set(entries.map((e) => (planById.get(e.planId)?.currency || "USD").toUpperCase()));
  if (currencies.size > 1) {
    return {
      error: `All plans on one account must use the same currency (found ${Array.from(currencies).join(", ")}). Put plans in another currency on a separate account.`,
    };
  }

  const sync = diffAccountPlans(activeRows, entries, accountKits);

  // A plan that was switched off can stay where it is, but can't be newly assigned.
  const newlyAssigned = [...sync.create.map((c) => c.planId), ...sync.update.filter((u) => u.previousPlanId).map((u) => u.planId)];
  const inactive = newlyAssigned.find((id) => planById.get(id)?.isActive === false);
  if (inactive) {
    return { error: `${planById.get(inactive)?.name ?? "That plan"} is inactive and can't be assigned. Activate it under Service Plans first.` };
  }

  return { sync, planNames: new Map(plans.map((p) => [p._id.toString(), p.name])) };
}

/** Applies a prepared plan sync: new plans start, changed ones update, removed ones end (kept for bill history). */
export async function applyPlanSync(
  accountId: mongoose.Types.ObjectId,
  customerId: string,
  { sync, planNames }: PreparedPlanSync,
  adminId: string
) {
  const log = (action: "PLAN_ADDED" | "PLAN_CHANGED" | "PLAN_REMOVED", meta: Record<string, unknown>) =>
    ActivityLog.create({ actor: adminId, targetCustomer: customerId, targetAccount: accountId, action, meta });

  for (const c of sync.create) {
    await Subscription.create({
      customer: customerId,
      customerAccount: accountId,
      plan: c.planId,
      status: "ACTIVE",
      staticIp: c.staticIp,
      terminalIds: c.kits,
    });
    await log("PLAN_ADDED", { planId: c.planId, planName: planNames.get(c.planId) ?? "" });
  }
  for (const u of sync.update) {
    await Subscription.updateOne(
      { _id: u.id, customerAccount: accountId, status: "ACTIVE" },
      { $set: { plan: u.planId, staticIp: u.staticIp, terminalIds: u.kits } }
    );
    if (u.previousPlanId) {
      await log("PLAN_CHANGED", {
        from: u.previousPlanId,
        to: u.planId,
        fromName: planNames.get(u.previousPlanId) ?? "",
        toName: planNames.get(u.planId) ?? "",
      });
    }
  }
  const now = new Date();
  for (const e of sync.end) {
    await Subscription.updateOne(
      { _id: e.id, customerAccount: accountId, status: "ACTIVE" },
      { $set: { status: "CANCELLED", endDate: now } }
    );
    await log("PLAN_REMOVED", { planId: e.planId, planName: planNames.get(e.planId) ?? "" });
  }
}

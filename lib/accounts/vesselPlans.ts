import "server-only";
import { Subscription } from "@/models/Subscription";
import { ActivityLog } from "@/models/ActivityLog";

// Service Plans are assigned to vessels. This is the only place that starts or
// ends a vessel's subscription, so history and the audit log stay complete.

type Actor = { actorId: string };

/**
 * Makes `planId` the vessel's active plan (null = no plan). A plan change ends
 * the current subscription and starts a new one; saving the same plan only
 * updates the static IP / name. Returns true when the plan changed.
 */
export async function setVesselPlan(
  p: {
    customerId: string;
    accountId: string;
    vesselId: string;
    vesselName?: string;
    planId: string | null;
    staticIp?: string;
  } & Actor
): Promise<boolean> {
  const active = await Subscription.findOne({ vesselId: p.vesselId, status: "ACTIVE" });
  const sameAccount = active?.customerAccount?.toString() === p.accountId;

  if (active && sameAccount && p.planId && active.plan.toString() === p.planId) {
    active.staticIp = p.staticIp ?? active.staticIp;
    active.vesselName = p.vesselName || active.vesselName;
    await active.save();
    return false;
  }
  if (!active && !p.planId) return false;

  const now = new Date();
  // End first: the unique index allows one ACTIVE plan per vessel.
  if (active) await Subscription.updateOne({ _id: active._id }, { $set: { status: "CANCELLED", endDate: now } });
  if (p.planId) {
    try {
      await Subscription.create({
        customer: p.customerId,
        customerAccount: p.accountId,
        vesselId: p.vesselId,
        vesselName: p.vesselName || active?.vesselName || "",
        plan: p.planId,
        status: "ACTIVE",
        startDate: now,
        staticIp: p.staticIp ?? "",
        terminalIds: sameAccount ? (active?.terminalIds ?? []) : [],
      });
    } catch (err) {
      // Don't leave the vessel without a plan because the new one failed.
      if (active) {
        await Subscription.updateOne({ _id: active._id }, { $set: { status: "ACTIVE", endDate: active.endDate ?? null } }).catch(() => undefined);
      }
      throw err;
    }
    // An account-level plan from before per-vessel plans is now superseded.
    await Subscription.updateMany(
      { customerAccount: p.accountId, status: "ACTIVE", vesselId: { $in: [null, ""] } },
      { $set: { status: "CANCELLED", endDate: now } }
    );
  }

  await ActivityLog.create({
    actor: p.actorId,
    targetCustomer: p.customerId,
    targetAccount: p.accountId,
    action: "PLAN_CHANGED",
    meta: { vesselId: p.vesselId, vesselName: p.vesselName ?? "", from: active?.plan.toString() ?? null, to: p.planId },
  });
  return true;
}

/** Ends the plans of vessels that are no longer linked to the account. */
export async function endPlansForUnlinkedVessels(
  p: { customerId: string; accountId: string; linkedVesselIds: string[] } & Actor
): Promise<void> {
  const orphaned = await Subscription.find({
    customerAccount: p.accountId,
    status: "ACTIVE",
    vesselId: { $gt: "", $nin: p.linkedVesselIds },
  })
    .select("vesselId vesselName")
    .lean();
  for (const s of orphaned) {
    await setVesselPlan({ ...p, vesselId: s.vesselId, vesselName: s.vesselName ?? "", planId: null });
  }
}

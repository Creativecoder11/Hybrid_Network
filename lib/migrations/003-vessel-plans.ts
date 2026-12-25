import { CustomerAccount } from "@/models/CustomerAccount";
import { Subscription } from "@/models/Subscription";
import { UsageRecord } from "@/models/UsageRecord";

// Moves plans and usage from the account to the vessel.
//
// Subscriptions: an account's current plan goes to its first vessel only. The
// account paid that fee once, so copying it to every vessel would multiply the
// customer's bill; the other vessels show "No plan" for an admin to assign.
// Accounts without a vessel keep their account-level plan, and stay billable.
//
// Usage: CDR rows never said which vessel they belong to, so usage is moved
// only when the account has exactly one vessel. Otherwise it stays
// account-level (vesselId "").
//
// Idempotent: only rows without a vesselId are touched.

const NO_VESSEL = { $in: [null, ""] };
const OLD_USAGE_INDEXES = ["customer_account_period_unique", "customer_1_customerAccount_1_periodMonth_1"];

export async function migrateToVesselPlans(log: (msg: string) => void) {
  // The old index allows one usage row per account and month, so it has to go
  // before any per-vessel row can be written.
  const existing = await UsageRecord.collection.indexes().catch((err: { code?: number }) => {
    if (err.code === 26) return []; // NamespaceNotFound: nothing stored yet
    throw err;
  });
  let droppedIndexes = 0;
  for (const index of existing) {
    if (index.name && OLD_USAGE_INDEXES.includes(index.name)) {
      await UsageRecord.collection.dropIndex(index.name);
      droppedIndexes++;
    }
  }
  await UsageRecord.updateMany({ vesselId: null }, { $set: { vesselId: "" } });

  const totals = { subscriptionsMoved: 0, duplicatesEnded: 0, usageMoved: 0, vesselsWithoutPlan: 0 };
  const accounts = await CustomerAccount.find().select("accountNumber starlinkVesselIds").sort({ createdAt: 1 }).lean();

  for (const account of accounts) {
    const vesselIds = Array.from(new Set((account.starlinkVesselIds ?? []).filter(Boolean)));
    if (vesselIds.length === 0) continue;
    const scope = { customerAccount: account._id };

    const legacyActive = await Subscription.find({ ...scope, status: "ACTIVE", vesselId: NO_VESSEL })
      .sort({ createdAt: -1 })
      .select("_id")
      .lean();
    if (legacyActive.length > 0) {
      const alreadyMoved = await Subscription.exists({ ...scope, status: "ACTIVE", vesselId: { $in: vesselIds } });
      const takenElsewhere = await Subscription.exists({
        customerAccount: { $ne: account._id },
        status: "ACTIVE",
        vesselId: vesselIds[0],
      });
      if (takenElsewhere && !alreadyMoved) {
        log(`Account ${account.accountNumber}: vessel ${vesselIds[0]} already has a plan under another account; plan left on the account.`);
      } else {
        // Billing only ever used the newest active plan; older ones are leftovers.
        const superseded = alreadyMoved ? legacyActive : legacyActive.slice(1);
        const ended = await Subscription.updateMany(
          { _id: { $in: superseded.map((s) => s._id) } },
          { $set: { status: "CANCELLED", endDate: new Date() } }
        );
        totals.duplicatesEnded += ended.modifiedCount;
        if (!alreadyMoved) {
          await Subscription.updateOne({ _id: legacyActive[0]._id }, { $set: { vesselId: vesselIds[0] } });
          totals.subscriptionsMoved++;
        }
      }
    }

    if (vesselIds.length === 1) {
      // Past plans of a single-vessel account were that vessel's plans.
      const past = await Subscription.updateMany(
        { ...scope, status: { $ne: "ACTIVE" }, vesselId: NO_VESSEL },
        { $set: { vesselId: vesselIds[0] } }
      );
      totals.subscriptionsMoved += past.modifiedCount;

      const monthsWithVesselUsage = await UsageRecord.distinct("periodMonth", { ...scope, vesselId: { $gt: "" } });
      const usage = await UsageRecord.updateMany(
        { ...scope, vesselId: "", periodMonth: { $nin: monthsWithVesselUsage } },
        { $set: { vesselId: vesselIds[0] } }
      );
      totals.usageMoved += usage.modifiedCount;
    }

    const planned = await Subscription.distinct("vesselId", { status: "ACTIVE", vesselId: { $in: vesselIds } });
    const unplanned = vesselIds.filter((id) => !planned.includes(id));
    if (unplanned.length > 0) {
      totals.vesselsWithoutPlan += unplanned.length;
      log(`Account ${account.accountNumber}: needs a plan assigned for vessel(s) ${unplanned.join(", ")}`);
    }
  }

  await UsageRecord.createIndexes();
  await Subscription.createIndexes();

  log(
    `Plans moved to vessels: ${totals.subscriptionsMoved}; superseded plans ended: ${totals.duplicatesEnded}; usage rows moved: ${totals.usageMoved}; vessels still without a plan: ${totals.vesselsWithoutPlan}; old usage indexes dropped: ${droppedIndexes}`
  );
  return { ...totals, droppedIndexes };
}

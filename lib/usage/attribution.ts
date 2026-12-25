import { UsageRecord } from "@/models/UsageRecord";

/**
 * Moves an account's vessel-less usage row for a month onto its only vessel.
 * Does nothing when the account has several vessels, or when any vessel
 * already has usage that month: it is then not safe to say whose it was.
 */
export async function claimAccountLevelUsage(params: {
  customerId: string;
  accountId: string;
  accountVesselIds: string[];
  periodMonth: string;
}): Promise<void> {
  if (params.accountVesselIds.length !== 1) return;
  const scope = { customer: params.customerId, customerAccount: params.accountId, periodMonth: params.periodMonth };
  if (!(await UsageRecord.exists({ ...scope, vesselId: { $in: [null, ""] } }))) return;
  if (await UsageRecord.exists({ ...scope, vesselId: { $gt: "" } })) return;
  try {
    await UsageRecord.updateOne({ ...scope, vesselId: { $in: [null, ""] } }, { $set: { vesselId: params.accountVesselIds[0] } });
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err; // a concurrent write created the vessel's row
  }
}

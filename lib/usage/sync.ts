import "server-only";
import { UsageRecord } from "@/models/UsageRecord";
import { getVesselDataUsage, getVesselDataUsageHistory } from "@/lib/starlink/usage";
import { describeStarlinkError, friendlyStarlinkErrorMessage } from "@/lib/starlink/client";
import type { SlashDataUsage } from "@/lib/starlink/types";
import { claimAccountLevelUsage } from "@/lib/usage/attribution";
import { periodBounds } from "@/lib/usage/period";

// Snapshots SLASH data usage into UsageRecord, one row per vessel per month.
// There is no scheduler: billing previews, the admin "Sync" button and portal
// visits trigger it.

const GB = 1_000_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;
// SLASH keeps ingesting a day's data for a while, so a month is only treated
// as final once it has been read this long after it ended.
const SETTLE_MS = 2 * DAY_MS;

/** totalGB includes nonBillableGB (diagnostic traffic), which customers don't pay for. */
export function billableBytes(u: { priorityGB: number; standardGB: number }): number {
  return Math.round((u.priorityGB + u.standardGB) * GB);
}

/** True when a Starlink billing cycle is exactly this calendar month. */
export function cycleMatchesPeriod(u: Pick<SlashDataUsage, "billingCycleStart" | "billingCycleEnd">, periodMonth: string): boolean {
  const { start, end } = periodBounds(periodMonth);
  const cycleEnd = Date.parse(u.billingCycleEnd);
  return (
    u.billingCycleStart?.slice(0, 10) === start.toISOString().slice(0, 10) &&
    cycleEnd > end.getTime() - DAY_MS &&
    cycleEnd < end.getTime() + DAY_MS
  );
}

/**
 * Billable bytes for a calendar month, or null when SLASH has no data for it.
 * The current-cycle figure is used only if the cycle is that month; cycles can
 * start on any day, and then the month is added up from daily history instead.
 */
export async function fetchSlashUsageForPeriod(vesselId: string, periodMonth: string, now = new Date()): Promise<number | null> {
  const { start, end } = periodBounds(periodMonth);
  if (now < start) return null;

  if (now < end) {
    const current = await getVesselDataUsage(vesselId);
    if (cycleMatchesPeriod(current, periodMonth)) {
      return current.lastUpdatedAt === null ? null : billableBytes(current);
    }
  }

  const lastInstant = new Date(end.getTime() - 1000);
  const points = await getVesselDataUsageHistory(vesselId, { startDate: start, endDate: now < lastInstant ? now : lastInstant });
  const monthPrefix = start.toISOString().slice(0, 7);
  const inMonth = points.filter((p) => p.date.startsWith(monthPrefix));
  return inMonth.length === 0 ? null : inMonth.reduce((sum, p) => sum + billableBytes(p), 0);
}

export type SyncResult = { vesselId: string; status: "synced" | "fresh" | "no-data" | "error"; error?: string };

export async function syncVesselUsage(params: {
  customerId: string;
  accountId: string;
  vesselId: string;
  accountVesselIds: string[];
  periodMonth: string;
  /** Reuse a snapshot younger than this. 0 always reads SLASH. */
  maxAgeMs: number;
}): Promise<SyncResult> {
  const { vesselId, periodMonth } = params;
  const filter = { customer: params.customerId, customerAccount: params.accountId, vesselId, periodMonth };

  await claimAccountLevelUsage(params);
  const existing = await UsageRecord.findOne(filter).select("slashSyncedAt").lean();
  const syncedAt = existing?.slashSyncedAt ? new Date(existing.slashSyncedAt).getTime() : null;
  if (syncedAt !== null) {
    const settled = syncedAt >= periodBounds(periodMonth).end.getTime() + SETTLE_MS;
    if (settled || Date.now() - syncedAt < params.maxAgeMs) return { vesselId, status: "fresh" };
  }

  let bytes: number | null;
  try {
    bytes = await fetchSlashUsageForPeriod(vesselId, periodMonth);
  } catch (err) {
    console.error(`[usage] SLASH usage for ${vesselId} ${periodMonth}: ${describeStarlinkError(err)}`);
    return { vesselId, status: "error", error: friendlyStarlinkErrorMessage(err) };
  }
  if (bytes === null) return { vesselId, status: "no-data" };

  const write = () =>
    UsageRecord.updateOne(
      filter,
      { $set: { slashDataBytes: bytes, slashSyncedAt: new Date() }, $setOnInsert: { source: "SLASH" } },
      { upsert: true, setDefaultsOnInsert: true }
    );
  try {
    await write();
  } catch (err) {
    // Two syncs inserting the same new row: the second becomes an update.
    if ((err as { code?: number }).code !== 11000) throw err;
    await write();
  }
  return { vesselId, status: "synced" };
}

export async function syncAccountUsage(params: {
  customerId: string;
  accountId: string;
  accountVesselIds: string[];
  periodMonth: string;
  maxAgeMs: number;
  /** Limit the sync to these vessels; defaults to the whole account. */
  vesselIds?: string[];
}): Promise<SyncResult[]> {
  return Promise.all((params.vesselIds ?? params.accountVesselIds).map((vesselId) => syncVesselUsage({ ...params, vesselId })));
}

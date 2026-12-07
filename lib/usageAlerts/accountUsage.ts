import "server-only";
import { connectDB } from "@/lib/db/connect";
import { CustomerAccount } from "@/models/CustomerAccount";
import { User, CUSTOMER_PROFILE_FILTER } from "@/models/User";
import { UsageRecord } from "@/models/UsageRecord";
import { Subscription } from "@/models/Subscription";
import { currentPeriodMonth } from "@/lib/portal/data";
import { listCurrentDataUsage, getVesselDataUsage } from "@/lib/starlink/usage";
import { getVesselServicePlan } from "@/lib/starlink/service-plans";
import { describeStarlinkError, hasSlashApiKey } from "@/lib/starlink/client";
import type { UsageAlertSource } from "@/models/UsageAlert";
import { cdrCycleKey, slashCycleKey } from "./thresholds";

// Current-cycle data usage vs allowance for every active Customer Account,
// computed the same way as the portal Overview's usage donut
// (app/portal/page.tsx + components/portal/OverviewClient.tsx), so a notice
// never disagrees with what the customer sees when they sign in:
//
// - Accounts with Starlink service lines: live SLASH usage (total GB) against
//   the sum of each line's allocated (else priority) data. No allowance on any
//   line = unlimited/unknown = no alerts.
// - Accounts without service lines: this month's CDR usage against the sum of
//   the account's active Hybrid Networks plans' data allowance.
//
// One deliberate difference: the portal falls back to summing the last 30 days
// of history when SLASH reports 0 GB for the cycle. That window can include the
// previous cycle, so it is not used here — it would send false alerts on the
// first day of a new cycle.

export type AccountUsageSnapshot = {
  accountId: string;
  accountNumber: string;
  customerId: string;
  recipient: string;
  source: UsageAlertSource;
  usedGB: number;
  allowanceGB: number | null;
  cycleKey: string;
};

type EligibleAccount = {
  accountId: string;
  accountNumber: string;
  customerId: string;
  recipient: string;
  vesselIds: string[];
};

const GB = 1_000_000_000;
const SLASH_CONCURRENCY = 4;

const round2 = (n: number) => Math.round(n * 100) / 100;
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export async function loadAccountUsageSnapshots(): Promise<AccountUsageSnapshot[]> {
  const accounts = await loadEligibleAccounts();
  const [slash, cdr] = await Promise.all([
    slashSnapshots(accounts.filter((a) => a.vesselIds.length > 0)),
    cdrSnapshots(accounts.filter((a) => a.vesselIds.length === 0)),
  ]);
  return [...slash, ...cdr];
}

/**
 * ACTIVE accounts whose Customer Profile is not suspended and has an email.
 * The "Service status: Active" line in the notice relies on this filter.
 */
async function loadEligibleAccounts(): Promise<EligibleAccount[]> {
  await connectDB();
  const accounts = await CustomerAccount.find({ status: "ACTIVE" })
    .select("customer accountNumber starlinkVesselIds")
    .lean();
  if (accounts.length === 0) return [];

  const profileIds = Array.from(new Set(accounts.map((a) => a.customer.toString())));
  const profiles = await User.find({ ...CUSTOMER_PROFILE_FILTER, _id: { $in: profileIds }, status: { $ne: "SUSPENDED" } })
    .select("email starlinkVesselId")
    .lean();
  const profileById = new Map(profiles.map((p) => [p._id.toString(), p]));

  return accounts.flatMap((a) => {
    const profile = profileById.get(a.customer.toString());
    if (!profile?.email) return [];
    // Same as listAuthorizedAccounts(): a legacy profile-level vessel is shown
    // on each of the profile's accounts in the portal, so it counts here too.
    const vesselIds = Array.from(
      new Set([...(a.starlinkVesselIds ?? []), profile.starlinkVesselId ?? ""].map((v) => v.trim()).filter(Boolean))
    );
    return [
      {
        accountId: a._id.toString(),
        accountNumber: a.accountNumber,
        customerId: profile._id.toString(),
        recipient: profile.email,
        vesselIds,
      },
    ];
  });
}

async function slashSnapshots(accounts: EligibleAccount[]): Promise<AccountUsageSnapshot[]> {
  if (accounts.length === 0 || !hasSlashApiKey()) return [];

  let bulk: Awaited<ReturnType<typeof listCurrentDataUsage>>;
  try {
    bulk = await listCurrentDataUsage();
  } catch (err) {
    console.error(`[usage-alerts] SLASH usage unavailable, Starlink accounts skipped this run: ${describeStarlinkError(err)}`);
    return [];
  }

  const periodMonth = currentPeriodMonth();
  const results = await mapWithConcurrency(accounts, SLASH_CONCURRENCY, async (a): Promise<AccountUsageSnapshot | null> => {
    try {
      // Every line must report usage, as on the Overview; a partial sum would
      // understate usage, and a fallback to CDR could flip the cycle key.
      const usages = await Promise.all(a.vesselIds.map((id) => bulk.get(id) ?? getVesselDataUsage(id)));
      const usedGB = round2(usages.reduce((sum, u) => sum + (isNumber(u.totalGB) ? u.totalGB : 0), 0));
      if (usedGB <= 0) return null; // nothing to alert on; skip the plan lookups

      const plans = await Promise.all(a.vesselIds.map((id) => getVesselServicePlan(id)));
      const lineAllowances = plans.map((p) => p.allocatedDataGB ?? p.priorityDataGB ?? null);
      const allowanceGB = lineAllowances.every(isNumber)
        ? round2(lineAllowances.reduce((sum, v) => sum + v, 0))
        : null;

      return {
        accountId: a.accountId,
        accountNumber: a.accountNumber,
        customerId: a.customerId,
        recipient: a.recipient,
        source: "SLASH",
        usedGB,
        allowanceGB,
        cycleKey: slashCycleKey(usages.map((u) => u.billingCycleStart), periodMonth),
      };
    } catch (err) {
      console.error(`[usage-alerts] account ${a.accountNumber} skipped this run: ${describeStarlinkError(err)}`);
      return null;
    }
  });
  return results.filter((r): r is AccountUsageSnapshot => r !== null);
}

async function cdrSnapshots(accounts: EligibleAccount[]): Promise<AccountUsageSnapshot[]> {
  if (accounts.length === 0) return [];
  const periodMonth = currentPeriodMonth();
  const ids = accounts.map((a) => a.accountId);

  const [usageRows, subscriptions] = await Promise.all([
    UsageRecord.find({ customerAccount: { $in: ids }, periodMonth }).select("customerAccount volumeDataBytes").lean(),
    Subscription.find({ customerAccount: { $in: ids }, status: "ACTIVE" })
      .select("customerAccount plan")
      .populate<{ plan: { dataAllowanceGB?: number | null } | null }>("plan", "dataAllowanceGB")
      .lean(),
  ]);

  const bytesByAccount = new Map<string, number>();
  for (const u of usageRows) {
    const key = u.customerAccount?.toString();
    if (key) bytesByAccount.set(key, (bytesByAccount.get(key) ?? 0) + (u.volumeDataBytes ?? 0));
  }
  // Like the Overview: plans with no allowance are ignored; no allowance on
  // any plan means unlimited.
  const allowanceByAccount = new Map<string, number>();
  for (const s of subscriptions) {
    const key = s.customerAccount?.toString();
    const gb = s.plan?.dataAllowanceGB;
    if (key && isNumber(gb)) allowanceByAccount.set(key, (allowanceByAccount.get(key) ?? 0) + gb);
  }

  return accounts.flatMap((a) => {
    const usedGB = round2((bytesByAccount.get(a.accountId) ?? 0) / GB);
    if (usedGB <= 0) return [];
    const allowance = allowanceByAccount.get(a.accountId);
    return [
      {
        accountId: a.accountId,
        accountNumber: a.accountNumber,
        customerId: a.customerId,
        recipient: a.recipient,
        source: "CDR" as const,
        usedGB,
        allowanceGB: allowance === undefined ? null : round2(allowance),
        cycleKey: cdrCycleKey(periodMonth),
      },
    ];
  });
}

/** Runs `fn` over `items` with at most `limit` in flight (SLASH has per-minute rate limits). */
async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

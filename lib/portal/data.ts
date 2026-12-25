import "server-only";
import { connectDB } from "@/lib/db/connect";
import { Subscription } from "@/models/Subscription";
import { UsageRecord } from "@/models/UsageRecord";
import { getVesselHourlySpeeds } from "@/lib/starlink/connectivity";
import type { SlashConnectivityHistoryPoint } from "@/lib/starlink/types";
import { hourlyRangeStart, sumHourlyUsage } from "@/lib/portal/usageRange";
import { aggregateAccountPeriod, aggregateByPeriod, resolveVesselUsage, toGB } from "@/lib/usage/aggregate";
import { currentDayOfMonth, currentPeriodMonth, daysInPeriod, previousPeriodMonth } from "@/lib/usage/period";
import { billableBytes, syncAccountUsage } from "@/lib/usage/sync";
import { getVessel } from "@/lib/starlink/vessels";
import { getVesselServicePlan } from "@/lib/starlink/service-plans";
import { getVesselDataUsage, getVesselDataUsageHistory } from "@/lib/starlink/usage";
import { describeStarlinkError, friendlyStarlinkErrorMessage } from "@/lib/starlink/client";
import type { PortalAccount } from "@/lib/accounts/access";
import type {
  PortalDailyUsageRow,
  PortalHourlyUsageRow,
  PortalPlanInfo,
  PortalServiceLinePlan,
  PortalUsageInfo,
  PortalVesselPlan,
} from "@/lib/types/portal";

// Account-scoped portal data. Callers pass the account from a PortalContext,
// which has already been authorized for the logged-in user.

export { currentPeriodMonth };

export function dayOfMonthOrFull(periodMonth: string): number {
  return currentPeriodMonth() === periodMonth ? currentDayOfMonth() : daysInPeriod(periodMonth);
}

type PlanLean = {
  name: string;
  provider: string;
  monthlyPrice: number;
  currency: string;
  dataAllowanceGB?: number | null;
  voiceMinutes?: number | null;
  smsCount?: number | null;
  speedMbps?: number | null;
  sharedRatio?: string | null;
};

/** Every vessel on the account with its own plan and recorded usage for the month (database). */
export async function getVesselPlans(account: PortalAccount, periodMonth: string): Promise<PortalVesselPlan[]> {
  await connectDB();
  const [subscriptions, usageRows] = await Promise.all([
    Subscription.find({ customerAccount: account.id, status: "ACTIVE" }).sort({ createdAt: -1 }).populate("plan").lean(),
    UsageRecord.find({ customerAccount: account.id, periodMonth }).lean(),
  ]);

  const toPlanInfo = (sub: (typeof subscriptions)[number] | undefined): PortalPlanInfo | null => {
    const plan = sub?.plan as unknown as PlanLean | null | undefined;
    if (!sub || !plan) return null;
    return {
      planName: plan.name,
      provider: plan.provider,
      monthlyPrice: plan.monthlyPrice,
      currency: plan.currency,
      dataAllowanceGB: plan.dataAllowanceGB ?? null,
      voiceMinutes: plan.voiceMinutes ?? null,
      smsCount: plan.smsCount ?? null,
      speedMbps: plan.speedMbps ?? null,
      sharedRatio: plan.sharedRatio ?? "",
      staticIp: sub.staticIp ?? "",
      subscriptionStatus: sub.status,
      startDate: sub.startDate ? new Date(sub.startDate).toISOString() : "",
      terminalIds: sub.terminalIds ?? [],
    };
  };

  const rows = account.starlinkVesselIds.map((vesselId): PortalVesselPlan => {
    const sub = subscriptions.find((s) => s.vesselId === vesselId);
    const usage = resolveVesselUsage(usageRows, vesselId, account.starlinkVesselIds);
    return {
      vesselId,
      vesselName: sub?.vesselName ?? "",
      plan: toPlanInfo(sub),
      usedGB: usage ? toGB(usage.volumeDataBytes) : null,
      usedVoiceMin: usage?.volumeMin ?? 0,
    };
  });

  // A plan from before per-vessel plans, on an account without vessels.
  const accountPlan = rows.some((r) => r.plan) ? null : toPlanInfo(subscriptions.find((s) => !s.vesselId));
  if (accountPlan) {
    const usage = usageRows.length > 0 ? aggregateAccountPeriod(usageRows) : null;
    rows.unshift({
      vesselId: "",
      vesselName: "",
      plan: accountPlan,
      usedGB: usage ? toGB(usage.volumeDataBytes) : null,
      usedVoiceMin: usage?.volumeMin ?? 0,
    });
  }
  return rows;
}

/**
 * The account's data allowance: the sum over its vessels' plans. null when a
 * plan is unlimited or a vessel has no plan, because no total then applies.
 */
export function totalAllowanceGB(vessels: PortalVesselPlan[]): number | null {
  if (vessels.length === 0) return null;
  let total = 0;
  for (const v of vessels) {
    if (!v.plan || v.plan.dataAllowanceGB === null) return null;
    total += v.plan.dataAllowanceGB;
  }
  return total;
}

/** Recorded usage for one month, summed over the account's vessels (database). */
export async function getUsageForPeriod(accountId: string, periodMonth: string): Promise<PortalUsageInfo | null> {
  await connectDB();
  const usage = aggregateByPeriod(await UsageRecord.find({ customerAccount: accountId, periodMonth }).lean()).get(periodMonth);
  if (!usage) return null;

  const dayCount = dayOfMonthOrFull(periodMonth);
  const dataGB = toGB(usage.volumeDataBytes);

  return {
    periodMonth,
    volumeDataGB: dataGB,
    volumeMin: usage.volumeMin,
    volumeMsg: usage.volumeMsg,
    volumeInBundleGB: toGB(usage.volumeInBundleBytes),
    dailyAverageGB: dayCount > 0 ? Math.round((dataGB / dayCount) * 100) / 100 : 0,
  };
}

/**
 * Refreshes the stored usage of the account's vessels for this and last month.
 * Run it with after(), so the customer never waits for it. Last month is
 * included because its final days arrive after the month has ended.
 */
export async function refreshAccountUsage(customerId: string, account: PortalAccount): Promise<void> {
  await connectDB();
  for (const periodMonth of [currentPeriodMonth(), previousPeriodMonth()]) {
    await syncAccountUsage({
      customerId,
      accountId: account.id,
      accountVesselIds: account.starlinkVesselIds,
      periodMonth,
      maxAgeMs: 60 * 60 * 1000,
    });
  }
}

function nullableNumber(v: number | null | undefined): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Starlink service-line plan + current-cycle usage for each of the account's vessels (SLASH). */
export async function getServiceLinePlans(account: PortalAccount): Promise<PortalServiceLinePlan[]> {
  return Promise.all(
    account.starlinkVesselIds.map(async (vesselId): Promise<PortalServiceLinePlan> => {
      const [vessel, plan, usage] = await Promise.allSettled([
        getVessel(vesselId),
        getVesselServicePlan(vesselId),
        getVesselDataUsage(vesselId),
      ]);
      const v = vessel.status === "fulfilled" ? vessel.value : null;
      const p = plan.status === "fulfilled" ? plan.value : null;
      const u = usage.status === "fulfilled" ? usage.value : null;
      const firstError = [vessel, plan, usage].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
      if (firstError) console.error(`[portal] SLASH plan/usage for ${vesselId}: ${describeStarlinkError(firstError.reason)}`);

      return {
        vesselId,
        serviceLineNumber: v?.serviceLineNumber ?? "",
        displayName: v?.serviceLineNickname || v?.vesselName || "Starlink service line",
        serviceLineActive: v ? v.serviceLineActive : null,
        allocatedDataGB: nullableNumber(p?.allocatedDataGB),
        priorityDataGB: nullableNumber(p?.priorityDataGB),
        standardDataGB: nullableNumber(p?.standardDataGB),
        blockDataGB: nullableNumber(p?.blockDataGB),
        topUpDataGB: nullableNumber(p?.topUpDataGB),
        isOptedIntoOverage: p ? p.isOptedIntoOverage : null,
        overageName: p?.overageName ?? null,
        autoRenew: p?.autoRenew ?? null,
        billingCycleStart: p?.billingCycleStart ?? u?.billingCycleStart ?? null,
        billingCycleEnd: p?.billingCycleEnd ?? u?.billingCycleEnd ?? null,
        currentActivationDate: p?.currentActivationDate ?? null,
        subscriptionEndDate: p?.subscriptionEndDate ?? null,
        usage: u
          ? {
              priorityGB: u.priorityGB,
              standardGB: u.standardGB,
              optInPriorityGB: u.optInPriorityGB,
              nonBillableGB: u.nonBillableGB,
              totalGB: u.totalGB,
              billableGB: toGB(billableBytes(u)),
              billingCycleStart: u.billingCycleStart,
              billingCycleEnd: u.billingCycleEnd,
              lastUpdatedAt: u.lastUpdatedAt ?? null,
            }
          : null,
        error: firstError ? friendlyStarlinkErrorMessage(firstError.reason) : null,
      };
    })
  );
}

/** Estimated data per hour for the last `hours` hours, summed across the account's vessels. */
export async function getHourlyUsage(
  account: PortalAccount,
  hours: number
): Promise<{ rows: PortalHourlyUsageRow[]; error: string | null }> {
  if (account.starlinkVesselIds.length === 0) return { rows: [], error: null };
  const now = new Date();
  const start = hourlyRangeStart(hours, now);
  const results = await Promise.allSettled(account.starlinkVesselIds.map((id) => getVesselHourlySpeeds(id, start)));

  const loaded: SlashConnectivityHistoryPoint[][] = [];
  let error: string | null = null;
  for (const r of results) {
    if (r.status === "fulfilled") {
      loaded.push(r.value);
      continue;
    }
    console.error(`[portal] SLASH hourly speeds: ${describeStarlinkError(r.reason)}`);
    error = friendlyStarlinkErrorMessage(r.reason);
  }
  return { rows: loaded.some((points) => points.length > 0) ? sumHourlyUsage(loaded, hours, now) : [], error };
}

/** Estimated data used over the last 24 hours, keyed by vessel ID. */
export async function getVesselLast24HoursUsage(account: PortalAccount): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (account.starlinkVesselIds.length === 0) return map;
  const now = new Date();
  const start = hourlyRangeStart(24, now);
  const results = await Promise.allSettled(
    account.starlinkVesselIds.map(async (id) => ({ id, points: await getVesselHourlySpeeds(id, start) }))
  );
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    const rows = sumHourlyUsage([r.value.points], 24, now);
    const total = rows.reduce((sum, row) => sum + row.dataGB, 0);
    map.set(r.value.id, Math.round(total * 100) / 100);
  }
  return map;
}

/** Daily usage for the last `days` UTC days including today (max 60), summed across the account's service lines (SLASH). */
export async function getDailyUsage(
  account: PortalAccount,
  days = 30
): Promise<{ rows: PortalDailyUsageRow[]; error: string | null }> {
  if (account.starlinkVesselIds.length === 0) return { rows: [], error: null };
  // Whole five minutes, so repeat visits hit the cached response.
  const end = new Date(Math.floor(Date.now() / 300_000) * 300_000);
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() - (Math.min(days, 60) - 1)));

  const results = await Promise.allSettled(
    account.starlinkVesselIds.map((id) => getVesselDataUsageHistory(id, { startDate: start, endDate: end }))
  );
  const byDate = new Map<string, PortalDailyUsageRow>();
  let error: string | null = null;
  for (const r of results) {
    if (r.status === "rejected") {
      console.error(`[portal] SLASH usage history: ${describeStarlinkError(r.reason)}`);
      error = friendlyStarlinkErrorMessage(r.reason);
      continue;
    }
    for (const p of r.value) {
      const date = p.date.slice(0, 10);
      const row = byDate.get(date) ?? { date, priorityGB: 0, standardGB: 0, nonBillableGB: 0, totalGB: 0 };
      row.priorityGB += p.priorityGB;
      row.standardGB += p.standardGB;
      row.nonBillableGB += p.nonBillableGB;
      row.totalGB += p.totalGB;
      byDate.set(date, row);
    }
  }
  const rows = Array.from(byDate.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((r) => ({
      date: r.date,
      priorityGB: Math.round(r.priorityGB * 100) / 100,
      standardGB: Math.round(r.standardGB * 100) / 100,
      nonBillableGB: Math.round(r.nonBillableGB * 100) / 100,
      totalGB: Math.round(r.totalGB * 100) / 100,
    }));
  return { rows, error };
}

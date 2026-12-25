import "server-only";
import { Invoice } from "@/models/Invoice";
import type { BillingStats } from "@/lib/types/billing";
import { currentPeriodMonth, daysInPeriod, daysLeftInMonth, previousPeriodMonth } from "@/lib/usage/period";
import { formatPeriodMonth } from "@/lib/utils/format";

function currentAndPrevPeriod(): { current: string; prev: string } {
  const now = new Date();
  return { current: currentPeriodMonth(now), prev: previousPeriodMonth(now) };
}

export function currentBillingCycle(now = new Date()): { periodMonth: string; cycleLabel: string; cycleDaysLeft: number } {
  const periodMonth = currentPeriodMonth(now);
  return {
    periodMonth,
    cycleLabel: `1–${daysInPeriod(periodMonth)} ${formatPeriodMonth(periodMonth)}`,
    cycleDaysLeft: daysLeftInMonth(now),
  };
}

export async function getBillingStats(): Promise<BillingStats> {
  const { current, prev } = currentAndPrevPeriod();
  const { cycleLabel, cycleDaysLeft } = currentBillingCycle();

  const [billedAgg, prevBilledAgg, collectedAgg, pendingAgg, overdueAgg] = await Promise.all([
    Invoice.aggregate([
      { $match: { periodMonth: current, status: { $ne: "CANCELLED" } } },
      { $group: { _id: null, total: { $sum: "$total" } } },
    ]),
    Invoice.aggregate([
      { $match: { periodMonth: prev, status: { $ne: "CANCELLED" } } },
      { $group: { _id: null, total: { $sum: "$total" } } },
    ]),
    Invoice.aggregate([
      { $match: { periodMonth: current, status: "PAID" } },
      { $group: { _id: null, total: { $sum: "$total" } } },
    ]),
    Invoice.aggregate([
      { $match: { periodMonth: current, status: "DRAFT" } },
      { $group: { _id: null, total: { $sum: "$total" }, count: { $sum: 1 } } },
    ]),
    Invoice.aggregate([
      { $match: { status: "OVERDUE" } },
      { $group: { _id: null, total: { $sum: "$total" }, count: { $sum: 1 } } },
    ]),
  ]);

  const billedThisCycle = billedAgg[0]?.total ?? 0;
  const billedPrevCycle = prevBilledAgg[0]?.total ?? 0;
  const collected = collectedAgg[0]?.total ?? 0;

  return {
    billedThisCycle,
    billedTrendPct:
      billedPrevCycle > 0
        ? ((billedThisCycle - billedPrevCycle) / billedPrevCycle) * 100
        : billedThisCycle > 0
          ? 100
          : 0,
    collected,
    collectionRate: billedThisCycle > 0 ? (collected / billedThisCycle) * 100 : 0,
    pendingReviewAmount: pendingAgg[0]?.total ?? 0,
    pendingReviewCount: pendingAgg[0]?.count ?? 0,
    overdueAmount: overdueAgg[0]?.total ?? 0,
    overdueCount: overdueAgg[0]?.count ?? 0,
    cycleLabel,
    cycleDaysLeft,
  };
}

export function buildPlanSpecLabel(plan: {
  provider: string;
  speedMbps?: number | null;
  sharedRatio?: string | null;
  dataAllowanceGB?: number | null;
}): string {
  if (plan.speedMbps) {
    return plan.sharedRatio ? `Dedicated: ${plan.sharedRatio} ${plan.speedMbps} Mbps` : `${plan.speedMbps} Mbps`;
  }
  if (plan.dataAllowanceGB) {
    return `Data Allowance: ${plan.dataAllowanceGB} GB`;
  }
  return plan.provider;
}

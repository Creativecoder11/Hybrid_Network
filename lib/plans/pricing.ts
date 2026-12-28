import { fromCents, toCents } from "@/lib/billing/money";

/**
 * What a customer on this plan is billed each month: the base monthly price
 * plus the plan's additional cost (e.g. a TAC fee).
 */
export function planMonthlyTotal(plan: { monthlyPrice?: number | null; additionalCost?: number | null }): number {
  return fromCents(toCents(plan.monthlyPrice ?? 0) + toCents(plan.additionalCost ?? 0));
}

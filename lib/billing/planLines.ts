import { fromCents, toCents } from "@/lib/billing/money";
import { joinPlanNames } from "@/lib/plans/accountPlans";

// Bill lines for an account's active plans. Pure (no database) so the rules
// can be unit tested.

export type BillablePlan = {
  planId: string;
  name: string;
  monthlyPrice: number;
  additionalCost: number;
  additionalCostLabel: string;
};

export type PlanLineItem = {
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  amount: number;
};

/** What all the plans cost per month: each plan's base price plus its additional cost. */
export function plansMonthlyTotal(plans: BillablePlan[]): number {
  return fromCents(plans.reduce((sum, p) => sum + toCents(p.monthlyPrice) + toCents(p.additionalCost), 0));
}

/**
 * One line per plan and one per additional cost (e.g. a TAC fee). The same plan
 * added several times (say, once per ship) becomes one line with that quantity.
 */
export function planLineItems(plans: BillablePlan[]): PlanLineItem[] {
  const groups = new Map<string, { plan: BillablePlan; count: number }>();
  for (const p of plans) {
    const g = groups.get(p.planId);
    if (g) g.count += 1;
    else groups.set(p.planId, { plan: p, count: 1 });
  }
  const several = groups.size > 1;
  const lines: PlanLineItem[] = [];
  for (const { plan, count } of groups.values()) {
    const unit = count > 1 ? "plans" : "month";
    lines.push({
      description: `${plan.name} — Monthly Subscription`,
      quantity: count,
      unit,
      unitPrice: plan.monthlyPrice,
      amount: fromCents(toCents(plan.monthlyPrice) * count),
    });
    if (plan.additionalCost > 0) {
      const label = plan.additionalCostLabel || "Additional Cost";
      lines.push({
        // With several plans, say which plan the fee belongs to.
        description: several ? `${plan.name} — ${label}` : label,
        quantity: count,
        unit,
        unitPrice: plan.additionalCost,
        amount: fromCents(toCents(plan.additionalCost) * count),
      });
    }
  }
  return lines;
}

/**
 * Lines for a bill whose amount the admin entered. When it still equals the
 * plans' monthly total, every plan and fee gets its own line; when the admin
 * changed it, a single line carries the amount.
 */
export function billLinesForAmount(plans: BillablePlan[], amount: number): PlanLineItem[] {
  if (plans.length > 0 && toCents(amount) === toCents(plansMonthlyTotal(plans))) return planLineItems(plans);
  return [
    {
      description: `${joinPlanNames(plans.map((p) => p.name))} — Monthly Subscription`,
      quantity: 1,
      unit: "month",
      unitPrice: amount,
      amount,
    },
  ];
}

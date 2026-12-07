import "server-only";
import type { Types } from "mongoose";
import { connectDB } from "@/lib/db/connect";
import { User, CUSTOMER_PROFILE_FILTER } from "@/models/User";
import { Subscription } from "@/models/Subscription";
import { buildPlanSpecLabel } from "@/lib/billing/billingStats";
import type { BillableCustomerOption, BillablePlanSummary } from "@/lib/types/billing";
import { planMonthlyTotal } from "@/lib/plans/pricing";
import { joinPlanNames } from "@/lib/plans/accountPlans";
import { fromCents, toCents } from "@/lib/billing/money";

type CustomerLean = { _id: Types.ObjectId; name: string; createdAt?: Date };
type PlanLean = {
  _id: { toString(): string };
  name: string;
  provider: string;
  monthlyPrice: number;
  additionalCost?: number | null;
  currency?: string | null;
  speedMbps?: number | null;
  sharedRatio?: string | null;
  dataAllowanceGB?: number | null;
};
/** An active Subscription with plan and customerAccount (accountNumber) populated. */
type ActiveSubLean = {
  customer: { toString(): string };
  customerAccount?: unknown;
  plan?: unknown;
  createdAt?: Date;
};

/**
 * One option per Customer Account with at least one active plan; every plan on
 * the account goes on the same bill.
 */
export function toBillableOptions(customers: CustomerLean[], activeSubs: ActiveSubLean[]): BillableCustomerOption[] {
  const customerById = new Map(customers.map((c) => [c._id.toString(), c]));
  const byAccount = new Map<string, { customer: CustomerLean; accountNumber: string; plans: PlanLean[] }>();

  const sorted = [...activeSubs].sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0));
  for (const s of sorted) {
    const customer = customerById.get(s.customer.toString());
    const account = s.customerAccount as { _id: { toString(): string }; accountNumber: string } | null;
    const plan = s.plan as PlanLean | null;
    if (!customer || !account || !plan) continue;
    const key = account._id.toString();
    const entry = byAccount.get(key) ?? { customer, accountNumber: account.accountNumber, plans: [] };
    entry.plans.push(plan);
    byAccount.set(key, entry);
  }

  return Array.from(byAccount.entries())
    .map(([accountId, { customer: c, accountNumber, plans }]) => {
      const summaries: BillablePlanSummary[] = plans.map((p) => ({
        name: p.name,
        specLabel: buildPlanSpecLabel(p),
        monthlyPrice: planMonthlyTotal(p),
        currency: p.currency ?? "USD",
      }));
      const currencies = new Set(summaries.map((p) => p.currency.toUpperCase()));
      return {
        id: c._id.toString(),
        accountId,
        label: `${c.name} (${accountNumber})`,
        customerCode: accountNumber,
        customerSince: c.createdAt?.toISOString() ?? "",
        planId: plans[0]._id.toString(),
        planName: joinPlanNames(plans.map((p) => p.name)),
        planProvider: Array.from(new Set(plans.map((p) => p.provider))).join(", "),
        planSpecLabel: plans.length === 1 ? summaries[0].specLabel : `${plans.length} plans`,
        // What gets billed each month: every plan's base price plus its additional cost.
        planMonthlyPrice: fromCents(summaries.reduce((sum, p) => sum + toCents(p.monthlyPrice), 0)),
        planCurrency: summaries[0].currency,
        plans: summaries,
        mixedCurrency: currencies.size > 1,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

export async function getBillableCustomerOptions(): Promise<BillableCustomerOption[]> {
  await connectDB();
  const customers = await User.find(CUSTOMER_PROFILE_FILTER).sort({ name: 1 }).lean();
  const activeSubs = await Subscription.find({
    customer: { $in: customers.map((c) => c._id) },
    status: "ACTIVE",
  })
    .populate("plan")
    .populate("customerAccount", "accountNumber")
    .lean();
  return toBillableOptions(customers, activeSubs);
}

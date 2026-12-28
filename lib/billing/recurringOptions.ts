import "server-only";
import { connectDB } from "@/lib/db/connect";
import { User, CUSTOMER_PROFILE_FILTER } from "@/models/User";
import { Subscription } from "@/models/Subscription";
import { planMonthlyTotal } from "@/lib/plans/pricing";
import { planLabel } from "@/lib/billing/vesselLines";
import { fromCents, toCents } from "@/lib/billing/money";
import type { RecurringCustomerOption } from "@/lib/types/billing";

type PlanLean = {
  _id: { toString(): string };
  name: string;
  provider: string;
  monthlyPrice: number;
  additionalCost?: number | null;
  currency?: string | null;
};

/**
 * One option per Customer Account with at least one active vessel/account plan,
 * with the summed monthly total across all active plans on that account.
 */
export async function getRecurringCustomerOptions(): Promise<RecurringCustomerOption[]> {
  await connectDB();
  const customers = await User.find(CUSTOMER_PROFILE_FILTER).sort({ name: 1 }).lean();
  const activeSubs = await Subscription.find({
    customer: { $in: customers.map((c) => c._id) },
    status: "ACTIVE",
  })
    .populate("plan")
    .populate("customerAccount", "accountNumber")
    .sort({ createdAt: 1 })
    .lean();

  const customerById = new Map(customers.map((c) => [c._id.toString(), c]));
  const byAccount = new Map<
    string,
    { customer: (typeof customers)[number]; accountNumber: string; plans: PlanLean[] }
  >();

  for (const s of activeSubs) {
    const customer = customerById.get(s.customer.toString());
    const account = s.customerAccount as unknown as { _id: { toString(): string }; accountNumber: string } | null;
    const plan = s.plan as unknown as PlanLean | null;
    if (!customer || !account || !plan) continue;
    const key = account._id.toString();
    const entry = byAccount.get(key) ?? { customer, accountNumber: account.accountNumber, plans: [] };
    entry.plans.push(plan);
    byAccount.set(key, entry);
  }

  return Array.from(byAccount.entries())
    .map(([accountId, { customer: c, accountNumber, plans }]) => {
      const total = fromCents(plans.reduce((sum, p) => sum + toCents(planMonthlyTotal(p)), 0));
      return {
        id: c._id.toString(),
        accountId,
        label: `${c.name} (${accountNumber})`,
        customerCode: accountNumber,
        customerSince: (c.createdAt as Date | undefined)?.toISOString() ?? "",
        planName: planLabel(plans.map((p) => p.name)),
        planMonthlyPrice: total,
        planCurrency: plans[0]?.currency ?? "USD",
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

import "server-only";
import { connectDB } from "@/lib/db/connect";
import { Subscription } from "@/models/Subscription";
import "@/models/ServicePlan";
import type { TerminalRecord } from "@/lib/terminals/types";

type PlanLean = { name: string; dataAllowanceGB?: number | null };

/** Swaps Starlink's internal product code for the customer's own plan. */
export function applyCustomerPlan(terminal: TerminalRecord, plan: PlanLean | null): TerminalRecord {
  const name = plan?.name ?? "No plan assigned";
  const allowance = plan ? (plan.dataAllowanceGB ?? null) : terminal.planBilling.planAllowanceGB;
  const used = terminal.planBilling.monthlyUsageGB;
  return {
    ...terminal,
    activation: { ...terminal.activation, servicePlan: name },
    planBilling: {
      ...terminal.planBilling,
      assignedPlan: name,
      planAllowanceGB: allowance,
      excessUsageGB: allowance ? Math.round(Math.max(0, used - allowance) * 100) / 100 : 0,
    },
  };
}

/** Terminals as a customer may see them, each with its vessel's Hybrid Networks plan. */
export async function withCustomerPlans(accountId: string, terminals: TerminalRecord[]): Promise<TerminalRecord[]> {
  if (terminals.length === 0) return terminals;
  await connectDB();
  const subscriptions = await Subscription.find({ customerAccount: accountId, status: "ACTIVE" })
    .sort({ createdAt: -1 })
    .populate("plan")
    .lean();
  return terminals.map((t) => {
    const sub = subscriptions.find((s) => s.vesselId && s.vesselId === t.sourceVesselId);
    return applyCustomerPlan(t, (sub?.plan as unknown as PlanLean | null | undefined) ?? null);
  });
}

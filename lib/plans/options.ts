import "server-only";
import type { Types } from "mongoose";
import { connectDB } from "@/lib/db/connect";
import { ServicePlan } from "@/models/ServicePlan";
import { planMonthlyTotal } from "@/lib/plans/pricing";
import type { PlanOption } from "@/lib/types/admin";

type PlanLean = {
  _id: Types.ObjectId;
  name: string;
  provider: string;
  monthlyPrice: number;
  additionalCost?: number | null;
  currency?: string | null;
  sharedRatio?: string | null;
  speedMbps?: number | null;
};

/** A Service Plan as offered in the customer / account plan dropdowns. */
export function toPlanOption(p: PlanLean): PlanOption {
  return {
    id: p._id.toString(),
    name: p.name,
    provider: p.provider,
    // What the customer is billed each month: base price + additional cost.
    monthlyPrice: planMonthlyTotal(p),
    currency: p.currency ?? "USD",
    sharedRatio: p.sharedRatio ?? "",
    speedMbps: p.speedMbps ?? null,
  };
}

/** Active plans, read straight from the database (never cached). */
export async function getActivePlanOptions(): Promise<PlanOption[]> {
  await connectDB();
  const plans = await ServicePlan.find({ isActive: true }).sort({ name: 1 }).lean();
  return plans.map(toPlanOption);
}

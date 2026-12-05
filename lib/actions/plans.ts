"use server";

import { revalidatePath } from "next/cache";
import { connectDB } from "@/lib/db/connect";
import { ServicePlan } from "@/models/ServicePlan";
import { ActivityLog } from "@/models/ActivityLog";
import { getAuthorizedUser } from "@/lib/auth/dal";
import { servicePlanSchema } from "@/lib/validations/plan";
import { PLAN_PROVIDER_OTHER } from "@/lib/plans/providers";
import type { ActionState } from "@/lib/actions/customers";
import { getActivePlanOptions } from "@/lib/plans/options";
import type { PlanOption } from "@/lib/types/admin";

/**
 * Every page that shows plan names, prices or availability. "layout" also covers
 * nested routes such as /admin/customers/[id] and /admin/billing/recurring.
 */
function revalidatePlanPages() {
  revalidatePath("/admin/plans");
  revalidatePath("/admin/customers", "layout");
  revalidatePath("/admin/billing", "layout");
  revalidatePath("/portal/plans");
}

/**
 * Active plans for the customer / account forms. The modals call this when they open,
 * so a plan edited in another tab shows up even if the Customers page was already loaded.
 */
export async function listActivePlanOptionsAction(): Promise<PlanOption[] | null> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  // null (not []) so the form keeps the page's plans instead of emptying the dropdown.
  if (!admin) return null;
  return getActivePlanOptions();
}

function str(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
}

export async function savePlanAction(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  const id = str(formData, "id");

  // "Other" in the provider select means the admin typed a custom name.
  const providerChoice = str(formData, "provider");
  const provider = providerChoice === PLAN_PROVIDER_OTHER ? str(formData, "providerCustom") : providerChoice;

  const raw = {
    id: id || undefined,
    name: str(formData, "name"),
    provider,
    planType: str(formData, "planType") || "DATA",
    monthlyPrice: str(formData, "monthlyPrice"),
    currency: str(formData, "currency") || "USD",
    additionalCost: str(formData, "additionalCost") || "0",
    additionalCostLabel: str(formData, "additionalCostLabel"),
    dataAllowanceGB: str(formData, "dataAllowanceGB") || null,
    voiceMinutes: str(formData, "voiceMinutes") || null,
    smsCount: str(formData, "smsCount") || null,
    overageRatePerGB: str(formData, "overageRatePerGB") || "0",
    overageRatePerMin: str(formData, "overageRatePerMin") || "0",
    speedMbps: str(formData, "speedMbps") || null,
    sharedRatio: str(formData, "sharedRatio"),
    isActive: formData.get("isActive") === "on",
  };

  const parsed = servicePlanSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Please check the form and try again." };
  }

  await connectDB();

  const { id: planId, ...data } = parsed.data;

  if (planId) {
    const plan = await ServicePlan.findByIdAndUpdate(planId, data, { new: true });
    if (!plan) return { error: "Plan not found." };
    await ActivityLog.create({ actor: admin.id, action: "PLAN_UPDATED", meta: { planId, name: plan.name } });
  } else {
    const plan = await ServicePlan.create(data);
    await ActivityLog.create({ actor: admin.id, action: "PLAN_CREATED", meta: { planId: plan._id.toString(), name: plan.name } });
  }

  revalidatePlanPages();
  return { success: planId ? "Plan updated." : "Plan created." };
}

export async function togglePlanActiveAction(planId: string, isActive: boolean): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  await connectDB();
  const plan = await ServicePlan.findByIdAndUpdate(planId, { isActive }, { new: true });
  if (!plan) return { error: "Plan not found." };

  await ActivityLog.create({
    actor: admin.id,
    action: "PLAN_UPDATED",
    meta: { planId, isActive },
  });

  revalidatePlanPages();
  return { success: isActive ? "Plan activated." : "Plan deactivated." };
}

export async function deletePlanAction(planId: string): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN"]);
  if (!admin) return { error: "Only a Super Admin can delete plans." };

  await connectDB();

  const { Subscription } = await import("@/models/Subscription");
  const inUse = await Subscription.exists({ plan: planId, status: "ACTIVE" });
  if (inUse) {
    return { error: "This plan has active subscribers and can't be deleted. Deactivate it instead." };
  }

  const plan = await ServicePlan.findByIdAndDelete(planId);
  if (!plan) return { error: "Plan not found." };

  await ActivityLog.create({ actor: admin.id, action: "PLAN_UPDATED", meta: { planId, deleted: true } });

  revalidatePlanPages();
  return { success: "Plan deleted." };
}

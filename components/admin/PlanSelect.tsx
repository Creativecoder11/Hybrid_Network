import type { ComponentProps } from "react";
import { Select } from "@/components/ui/Select";
import { formatCurrency } from "@/lib/utils/format";
import type { PlanOption } from "@/lib/types/admin";

/**
 * Service Plan picker. `plans` holds only plans open for new sales, so a
 * vessel's current plan is added when it has been retired. Without it the
 * field would show "No plan" and saving would end the vessel's plan.
 */
export function PlanSelect({
  plans,
  current,
  ...props
}: Omit<ComponentProps<typeof Select>, "children"> & {
  plans: PlanOption[];
  current?: { planId: string; planName: string } | null;
}) {
  const retired = current?.planId && !plans.some((p) => p.id === current.planId) ? current : null;
  return (
    <Select {...props}>
      <option value="">No plan</option>
      {retired && <option value={retired.planId}>{retired.planName} (retired plan)</option>}
      {plans.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name} ({formatCurrency(p.monthlyPrice, p.currency)}/mo)
        </option>
      ))}
    </Select>
  );
}

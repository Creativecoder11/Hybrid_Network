"use client";

import { useActionState, useEffect } from "react";
import { Modal } from "@/components/ui/Modal";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Button } from "@/components/ui/Button";
import { PlanSelect } from "@/components/admin/PlanSelect";
import { assignVesselPlanAction } from "@/lib/actions/accounts";
import type { ActionState } from "@/lib/actions/customers";
import type { AccountVesselRow, PlanOption } from "@/lib/types/admin";

/** Assign, change or remove one vessel's Service Plan. */
export function VesselPlanModal({
  vessel,
  plans,
  onClose,
}: {
  vessel: AccountVesselRow;
  plans: PlanOption[];
  onClose: () => void;
}) {
  const [state, formAction, isPending] = useActionState<ActionState, FormData>(assignVesselPlanAction, undefined);

  useEffect(() => {
    if (state?.success) onClose();
  }, [state, onClose]);

  return (
    <Modal
      open
      onClose={onClose}
      title={`${vessel.planId ? "Change" : "Assign"} plan: ${vessel.vesselName || vessel.vesselId}`}
      description={`Account ${vessel.accountNumber}. Changing the plan ends the vessel's current subscription and starts a new one today.`}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="vessel-plan-form" loading={isPending}>
            Save Plan
          </Button>
        </>
      }
    >
      <form id="vessel-plan-form" action={formAction} className="space-y-4">
        <input type="hidden" name="accountId" value={vessel.accountId} />
        <input type="hidden" name="vesselId" value={vessel.vesselId} />
        <div>
          <Label htmlFor="vessel-plan">Service Plan</Label>
          <PlanSelect id="vessel-plan" name="planId" plans={plans} current={vessel} defaultValue={vessel.planId} />
        </div>
        <div>
          <Label htmlFor="vessel-static-ip">Static IP</Label>
          <Input id="vessel-static-ip" name="staticIp" defaultValue={vessel.staticIp} placeholder="Optional" />
        </div>
        {state?.error && (
          <div className="rounded-xl border border-red/30 bg-red/10 px-3.5 py-2.5 text-xs text-red">{state.error}</div>
        )}
      </form>
    </Modal>
  );
}

"use client";

import { startTransition, useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Select } from "@/components/ui/Select";
import { Label } from "@/components/ui/Label";
import { Button } from "@/components/ui/Button";
import { PlanSelect } from "@/components/admin/PlanSelect";
import { VesselSelect } from "@/components/admin/VesselSelect";
import { useAdminVessels } from "@/lib/hooks/useAdminVessels";
import { saveCustomerAccountAction } from "@/lib/actions/accounts";
import type { ActionState } from "@/lib/actions/customers";
import type { CustomerAccountRow, PlanOption } from "@/lib/types/admin";

function Field({ label, hint, required, children }: { label: string; hint?: string; required?: boolean; children: ReactNode }) {
  return (
    <div>
      <Label required={required}>{label}</Label>
      {children}
      {hint && <p className="mt-1 text-[11px] text-text-muted">{hint}</p>}
    </div>
  );
}

type VesselFormRow = { key: number; vesselId: string; vesselName: string; planId: string; planName: string; staticIp: string };

export function CustomerAccountFormModal({
  customerId,
  account,
  plans,
  onClose,
}: {
  customerId: string;
  account: CustomerAccountRow | null;
  plans: PlanOption[];
  onClose: () => void;
}) {
  const [state, formAction, isPending] = useActionState<ActionState, FormData>(saveCustomerAccountAction, undefined);

  const [vessels, setVessels] = useState<VesselFormRow[]>(() =>
    (account?.vessels ?? []).map((v, key) => ({ ...v, key }))
  );
  const nextKey = useRef(vessels.length);
  const {
    vessels: vesselOptions,
    isLoading: vesselsLoading,
    isValidating: vesselsValidating,
    error: vesselsError,
    refresh: refreshVessels,
  } = useAdminVessels(true);

  function updateVessel(key: number, vesselId: string, vesselName: string) {
    setVessels((list) => list.map((x) => (x.key === key ? { ...x, vesselId, vesselName } : x)));
  }

  function addVessel() {
    // The first vessel takes over a plan still held by the account itself.
    const inherited = vessels.length === 0 ? account?.accountPlan : null;
    setVessels((list) => [
      ...list,
      {
        key: nextKey.current++,
        vesselId: "",
        vesselName: "",
        planId: inherited?.planId ?? "",
        planName: inherited?.planName ?? "",
        staticIp: inherited?.staticIp ?? "",
      },
    ]);
  }

  useEffect(() => {
    if (state?.success) onClose();
  }, [state, onClose]);

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={account ? `Edit account ${account.accountNumber}` : "Add Customer Account"}
      description="The account number is the Customer Code on CDR files. CDR rows are only allocated to it when the code matches exactly (case-insensitive)."
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="account-form" loading={isPending}>
            {account ? "Save Account" : "Add Account"}
          </Button>
        </>
      }
    >
      <form
        id="account-form"
        className="space-y-4"
        // Submitted by hand: a form `action` resets uncontrolled fields after a
        // validation error, which would throw away the vessel rows just typed.
        onSubmit={(e) => {
          e.preventDefault();
          const formData = new FormData(e.currentTarget);
          startTransition(() => formAction(formData));
        }}
      >
        <input type="hidden" name="customerId" value={customerId} />
        {account && <input type="hidden" name="id" value={account.id} />}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Account Number (Customer Code)" required>
            <Input name="accountNumber" defaultValue={account?.accountNumber} required placeholder="e.g. 10001" className="font-mono" />
          </Field>
          <Field label="Account Name">
            <Input name="name" defaultValue={account?.name} placeholder="e.g. MV Pacific Star" />
          </Field>
          <Field label="Status">
            <Select name="status" defaultValue={account?.status ?? "ACTIVE"}>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
              <option value="CLOSED">Closed (CDR rows become unallocated)</option>
            </Select>
          </Field>
        </div>

        <div>
          <p className="mb-2 mt-2 text-xs font-bold uppercase tracking-wider text-accent-green">Starlink / SLASH</p>
          <p className="mb-3 text-[11px] text-text-muted">
            Vessel IDs come from the SLASH dashboard. Each vessel has its own Service Plan and is billed on its own usage.
            Removing a vessel here ends its plan.
          </p>
          <div className="mb-4 space-y-3">
            {vessels.map((v, i) => (
              <div key={v.key} className="rounded-xl border border-line bg-surface-raised p-3.5">
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-semibold text-text-primary">{v.vesselName || `Vessel ${i + 1}`}</p>
                  <button
                    type="button"
                    onClick={() => setVessels((list) => list.filter((x) => x.key !== v.key))}
                    className="rounded-lg p-1.5 text-text-muted hover:bg-red/10 hover:text-red"
                    aria-label={`Remove ${v.vesselName || v.vesselId || `vessel ${i + 1}`}`}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <Field label="Starlink Vessel" required>
                      <VesselSelect
                        name="vesselId"
                        value={v.vesselId}
                        fallbackName={v.vesselName}
                        onChange={(vesselId, vesselName) => updateVessel(v.key, vesselId, vesselName)}
                        vessels={vesselOptions}
                        loading={vesselsLoading}
                        refreshing={vesselsValidating}
                        loadError={vesselsError}
                        onRefresh={refreshVessels}
                        excludeAccountId={account?.id}
                        takenVesselIds={vessels.filter((x) => x.key !== v.key).map((x) => x.vesselId)}
                        placeholder="Search & select a vessel..."
                      />
                    </Field>
                  </div>
                  <Field label="Service Plan">
                    <PlanSelect name="vesselPlanId" plans={plans} current={v} defaultValue={v.planId} />
                  </Field>
                  <Field label="Static IP">
                    <Input name="vesselStaticIp" defaultValue={v.staticIp} placeholder="Optional" />
                  </Field>
                </div>
              </div>
            ))}
            {vessels.length === 0 && (
              <p className="rounded-xl border border-dashed border-line px-3.5 py-4 text-center text-xs text-text-muted">
                No vessels linked to this account.
              </p>
            )}
            <Button type="button" size="sm" variant="outline" onClick={addVessel}>
              <Plus className="size-4" />
              Add Vessel
            </Button>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Starlink Account Number" hint="e.g. ACC-1234567-12345-12 — needed for SLASH service-line WRITE actions.">
              <Input name="slashAccountNumber" defaultValue={account?.slashAccountNumber} className="font-mono" />
            </Field>
          </div>
        </div>

        <div>
          <p className="mb-2 mt-2 text-xs font-bold uppercase tracking-wider text-accent-green">CDR matching</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="ICCID / Kit IDs" hint="Only used for CDR rows that have no Customer Code.">
              <Textarea name="iccids" rows={2} defaultValue={account?.iccids.join("\n")} className="font-mono text-xs" />
            </Field>
            <Field label="Card Name" hint="Only used for CDR rows that have no Customer Code.">
              <Input name="cardName" defaultValue={account?.cardName} />
            </Field>
            <div className="sm:col-span-2">
              <Field
                label="Allowed Product Codes (optional)"
                hint="Leave empty to allow every active Product Code. When set, CDR rows with any other product become unallocated for this account."
              >
                <Input name="allowedProductCodes" defaultValue={account?.allowedProductCodes.join(", ")} className="font-mono" />
              </Field>
            </div>
          </div>
        </div>

        <div>
          <p className="mb-2 mt-2 text-xs font-bold uppercase tracking-wider text-accent-green">Alerts &amp; Billing Emails</p>
          <Field
            label="Additional Notification Emails (optional)"
            hint="Invoices, reminders and account alerts are automatically sent to every Portal User with access to this account, plus any extra emails listed here (one per line or comma separated)."
          >
            <Textarea
              name="alertEmails"
              rows={2}
              defaultValue={(account?.alertEmails ?? []).join("\n")}
              placeholder="e.g. billing@company.com, ops@vessel.com"
              className="text-xs"
            />
          </Field>
        </div>

        <Field label="Notes">
          <Textarea name="notes" rows={2} defaultValue={account?.notes} />
        </Field>

        {state?.error && (
          <div className="rounded-xl border border-red/30 bg-red/10 px-3.5 py-2.5 text-xs text-red">{state.error}</div>
        )}
      </form>
    </Modal>
  );
}

"use client";

import { useActionState, useEffect, useState, type ReactNode } from "react";
import { Modal } from "@/components/ui/Modal";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Select } from "@/components/ui/Select";
import { Label } from "@/components/ui/Label";
import { Button } from "@/components/ui/Button";
import { saveCustomerAccountAction } from "@/lib/actions/accounts";
import { listSelectableTerminalsAction, type SelectableTerminalOption } from "@/lib/actions/terminals";
import { useActivePlanOptions } from "@/lib/hooks/useActivePlanOptions";
import { AccountPlansEditor } from "@/components/admin/AccountPlansEditor";
import {
  LinkedTerminalsPicker,
  addToList,
  removeFromList,
  splitList,
  terminalKit,
  terminalVessel,
  kitsOnVessel,
} from "@/components/admin/LinkedTerminalsPicker";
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
  const [starlinkVesselIds, setStarlinkVesselIds] = useState(account?.starlinkVesselIds.join("\n") ?? "");
  const [iccids, setIccids] = useState(account?.iccids.join("\n") ?? "");
  const [name, setName] = useState(account?.name ?? "");
  const [terminals, setTerminals] = useState<SelectableTerminalOption[]>([]);
  const [loadingTerminals, setLoadingTerminals] = useState(true);
  const activePlans = useActivePlanOptions(plans);

  useEffect(() => {
    let cancelled = false;
    listSelectableTerminalsAction().then((list) => {
      if (cancelled) return;
      setTerminals(list);
      setLoadingTerminals(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function handleAddTerminal(term: SelectableTerminalOption) {
    const vessel = terminalVessel(term);
    if (vessel) setStarlinkVesselIds((prev) => addToList(prev, vessel));
    const kit = terminalKit(term);
    if (kit) setIccids((prev) => addToList(prev, kit));
    if (!name && term.displayName) setName(term.displayName);
  }

  function handleRemoveTerminal(vesselId: string) {
    setStarlinkVesselIds((prev) => removeFromList(prev, [vesselId]));
    // One vessel can carry several terminals: drop every one of their kits.
    const kits = kitsOnVessel(terminals, vesselId);
    if (kits.length > 0) setIccids((prev) => removeFromList(prev, kits));
  }

  useEffect(() => {
    if (state?.success) onClose();
  }, [state, onClose]);

  /** Ship name for a kit on this account, from the Starlink terminal list. */
  function kitLabel(kit: string): string | null {
    const t = terminals.find((x) => terminalKit(x) === kit || x.iccid === kit);
    return t && t.displayName !== t.serialNumber ? t.displayName : null;
  }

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
      <form id="account-form" action={formAction} className="space-y-4">
        <input type="hidden" name="customerId" value={customerId} />
        {account && <input type="hidden" name="id" value={account.id} />}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Account Number (Customer Code)" required>
            <Input name="accountNumber" defaultValue={account?.accountNumber} required placeholder="e.g. 10001" className="font-mono" />
          </Field>
          <Field label="Account Name">
            <Input
              name="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. MV Pacific Star"
            />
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
          <p className="mb-1 mt-2 text-xs font-bold uppercase tracking-wider text-accent-green">Service Plans</p>
          <p className="mb-3 text-[11px] text-text-muted">
            An account can have several plans. Each one is a separate line on the monthly bill. Removing a plan ends it;
            past bills keep it.
          </p>
          <AccountPlansEditor
            initialPlans={account?.plans ?? []}
            plans={activePlans}
            accountKits={splitList(iccids)}
            kitLabel={kitLabel}
          />
        </div>

        <div>
          <p className="mb-2 mt-2 text-xs font-bold uppercase tracking-wider text-accent-green">Starlink / Terminal Linkage</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field label="Linked Terminals">
                <LinkedTerminalsPicker
                  terminals={terminals}
                  loading={loadingTerminals}
                  vesselIds={splitList(starlinkVesselIds)}
                  kits={splitList(iccids)}
                  onAdd={handleAddTerminal}
                  onRemove={handleRemoveTerminal}
                />
              </Field>
            </div>

            <div className="sm:col-span-2">
              <Field
                label="Starlink Vessel ID(s)"
                hint="From Starlink/SLASH (e.g. 019ff593-6557-785c-ac33-36d11b7f301c). Added for each terminal above, or paste several, one per line."
              >
                <Textarea
                  name="starlinkVesselIds"
                  rows={2}
                  value={starlinkVesselIds}
                  onChange={(e) => setStarlinkVesselIds(e.target.value)}
                  className="font-mono text-xs"
                />
              </Field>
            </div>
            <Field label="Starlink Account Number" hint="e.g. ACC-1234567-12345-12 — needed for SLASH service-line WRITE actions.">
              <Input name="slashAccountNumber" defaultValue={account?.slashAccountNumber} className="font-mono" />
            </Field>
          </div>
        </div>

        <div>
          <p className="mb-2 mt-2 text-xs font-bold uppercase tracking-wider text-accent-green">CDR matching</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="ICCID / Kit IDs" hint="Only used for CDR rows that have no Customer Code. Auto-appended when choosing a terminal.">
              <Textarea
                name="iccids"
                rows={2}
                value={iccids}
                onChange={(e) => setIccids(e.target.value)}
                className="font-mono text-xs"
              />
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

"use client";

import { useActionState, useEffect, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Label } from "@/components/ui/Label";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/Switch";
import { savePlanAction } from "@/lib/actions/plans";
import type { ActionState } from "@/lib/actions/customers";
import type { PlanFull } from "@/lib/types/plan";
import { PLAN_PROVIDERS, PLAN_PROVIDER_MAX_LENGTH, PLAN_PROVIDER_OTHER as OTHER } from "@/lib/plans/providers";

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <Label required={required}>{label}</Label>
      {children}
    </div>
  );
}

/** Narrow symbol for an ISO currency code ("USD" → "$"); "$" when the code isn't valid yet. */
function currencySymbol(code: string): string {
  try {
    const part = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code.trim().toUpperCase() || "USD",
      currencyDisplay: "narrowSymbol",
    })
      .formatToParts(0)
      .find((p) => p.type === "currency");
    return part?.value ?? "$";
  } catch {
    return "$";
  }
}

/** Show a stored rate as money: 0 → "0.00", 2.5 → "2.50". */
function toMoney(value: number | null | undefined): string | undefined {
  return value == null ? undefined : value.toFixed(2);
}

/** Re-format what the admin typed to two decimals once they leave the field. */
function formatMoneyOnBlur(e: React.FocusEvent<HTMLInputElement>) {
  const raw = e.currentTarget.value.trim();
  if (raw === "") return;
  const n = Number(raw);
  if (Number.isFinite(n)) e.currentTarget.value = n.toFixed(2);
}

export function PlanFormModal({ plan, onClose }: { plan: PlanFull | null; onClose: () => void }) {
  const [state, formAction, isPending] = useActionState<ActionState, FormData>(savePlanAction, undefined);
  const [isActive, setIsActive] = useState(plan?.isActive ?? true);
  // A saved provider that isn't a preset was typed in under "Other".
  const isPreset = !!plan && (PLAN_PROVIDERS as readonly string[]).includes(plan.provider);
  const [providerChoice, setProviderChoice] = useState(!plan ? "Starlink" : isPreset ? plan.provider : OTHER);
  const initialCustom = plan && !isPreset ? plan.provider : "";
  const [currency, setCurrency] = useState(plan?.currency ?? "USD");
  const symbol = currencySymbol(currency);
  const moneyIcon = <span className="text-sm">{symbol}</span>;
  // Multi-letter symbols (e.g. "CHF") need more room than the default icon padding.
  const moneyPadding = symbol.length > 1 ? "pl-12" : undefined;

  useEffect(() => {
    if (state?.success) onClose();
  }, [state, onClose]);

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={plan ? `Edit ${plan.name}` : "Add Service Plan"}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="plan-form" loading={isPending}>
            {plan ? "Save Changes" : "Create Plan"}
          </Button>
        </>
      }
    >
      <form id="plan-form" action={formAction} className="space-y-4">
        {plan && <input type="hidden" name="id" value={plan.id} />}
        <input type="hidden" name="isActive" value={isActive ? "on" : ""} />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="Plan Name" required>
              <Input name="name" defaultValue={plan?.name} required minLength={2} />
            </Field>
          </div>
          <Field label="Provider" required>
            <Select name="provider" value={providerChoice} onChange={(e) => setProviderChoice(e.target.value)} required>
              {PLAN_PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
              <option value={OTHER}>Other</option>
            </Select>
            {providerChoice === OTHER && (
              <div className="mt-3">
                <Field label="Provider Name" required>
                  <Input
                    name="providerCustom"
                    defaultValue={initialCustom}
                    required
                    maxLength={PLAN_PROVIDER_MAX_LENGTH}
                    placeholder="e.g. Thuraya"
                  />
                </Field>
              </div>
            )}
          </Field>
          <Field label="Plan Type">
            <Select name="planType" defaultValue={plan?.planType ?? "DATA"}>
              <option value="DATA">Data</option>
              <option value="VOICE">Voice</option>
              <option value="HYBRID">Hybrid</option>
            </Select>
          </Field>
          <Field label="Monthly Price" required>
            <Input
              name="monthlyPrice"
              type="number"
              step="0.01"
              min={0}
              inputMode="decimal"
              placeholder="0.00"
              icon={moneyIcon}
              className={moneyPadding}
              defaultValue={toMoney(plan?.monthlyPrice)}
              onBlur={formatMoneyOnBlur}
              required
            />
          </Field>
          <Field label="Currency">
            <Input name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)} />
          </Field>
          <Field label="Additional Cost">
            <Input
              name="additionalCost"
              type="number"
              step="0.01"
              min={0}
              inputMode="decimal"
              placeholder="Blank = none"
              icon={moneyIcon}
              className={moneyPadding}
              defaultValue={toMoney(plan?.additionalCost || undefined)}
              onBlur={formatMoneyOnBlur}
            />
          </Field>
          <Field label="Additional Cost Description">
            <Input
              name="additionalCostLabel"
              maxLength={80}
              placeholder="e.g. TAC fee"
              defaultValue={plan?.additionalCostLabel}
            />
          </Field>
          <Field label="Data Allowance (GB)">
            <Input
              name="dataAllowanceGB"
              type="number"
              step="1"
              placeholder="Blank = unlimited"
              defaultValue={plan?.dataAllowanceGB ?? undefined}
            />
          </Field>
          <Field label="Voice Minutes">
            <Input
              name="voiceMinutes"
              type="number"
              step="1"
              placeholder="Blank = N/A"
              defaultValue={plan?.voiceMinutes ?? undefined}
            />
          </Field>
          <Field label="SMS Count">
            <Input
              name="smsCount"
              type="number"
              step="1"
              placeholder="Blank = N/A"
              defaultValue={plan?.smsCount ?? undefined}
            />
          </Field>
          <Field label="Overage Rate / GB">
            <Input
              name="overageRatePerGB"
              type="number"
              step="0.01"
              min={0}
              inputMode="decimal"
              placeholder="0.00"
              icon={moneyIcon}
              className={moneyPadding}
              defaultValue={toMoney(plan?.overageRatePerGB)}
              onBlur={formatMoneyOnBlur}
            />
          </Field>
          <Field label="Overage Rate / Min">
            <Input
              name="overageRatePerMin"
              type="number"
              step="0.01"
              min={0}
              inputMode="decimal"
              placeholder="0.00"
              icon={moneyIcon}
              className={moneyPadding}
              defaultValue={toMoney(plan?.overageRatePerMin)}
              onBlur={formatMoneyOnBlur}
            />
          </Field>
          <Field label="Speed (Mbps)">
            <Input name="speedMbps" type="number" step="1" defaultValue={plan?.speedMbps ?? undefined} />
          </Field>
          <Field label="Shared Ratio">
            <Input name="sharedRatio" placeholder="e.g. 1:8" defaultValue={plan?.sharedRatio} />
          </Field>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-line bg-surface-raised p-3.5">
          <div>
            <p className="text-sm font-medium text-text-primary">Plan is active</p>
            <p className="text-xs text-text-muted">Inactive plans can&apos;t be assigned to new customers.</p>
          </div>
          <Switch checked={isActive} onChange={setIsActive} />
        </div>

        {state?.error && (
          <div className="rounded-xl border border-red/30 bg-red/10 px-3.5 py-2.5 text-xs text-red">
            {state.error}
          </div>
        )}
      </form>
    </Modal>
  );
}

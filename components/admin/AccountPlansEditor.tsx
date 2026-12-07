"use client";

import { useState } from "react";
import { ChevronDown, Plus, Trash2, Wifi } from "lucide-react";
import { Select } from "@/components/ui/Select";
import { Input } from "@/components/ui/Input";
import { Checkbox } from "@/components/ui/Checkbox";
import { formatCurrency } from "@/lib/utils/format";
import type { AccountPlanRow, PlanOption } from "@/lib/types/admin";

type Row = {
  key: string;
  subscriptionId: string;
  planId: string;
  staticIp: string;
  kits: string[];
  kitsOpen: boolean;
};

let nextKey = 0;
const newKey = () => `new-${++nextKey}`;
const emptyRow = (): Row => ({ key: newKey(), subscriptionId: "", planId: "", staticIp: "", kits: [], kitsOpen: false });

/**
 * The account's service plans: any number of rows, each a plan, an optional
 * static IP and the kits it covers (posted empty when it covers every kit).
 * Every row posts planRowSubscriptionId / planRowPlanId / planRowStaticIp /
 * planRowKits, in order; saveCustomerAccountAction (and the Add / Edit
 * Customer actions, for the first account) sync them.
 */
export function AccountPlansEditor({
  initialPlans,
  plans,
  accountKits,
  kitLabel,
  minRows = 0,
}: {
  initialPlans: AccountPlanRow[];
  /** Active plans that can be picked. */
  plans: PlanOption[];
  /** Kits currently on the account (follows the form as terminals are added or removed). */
  accountKits: string[];
  /** Ship name for a kit, when known. */
  kitLabel: (kit: string) => string | null;
  /** Rows that must stay: starts with this many (empty ones if needed) and won't remove below it. */
  minRows?: number;
}) {
  const [rows, setRows] = useState<Row[]>(() => {
    const existing = initialPlans.map((p) => ({
      key: p.subscriptionId,
      subscriptionId: p.subscriptionId,
      planId: p.planId,
      staticIp: p.staticIp,
      kits: p.kits,
      kitsOpen: false,
    }));
    return [...existing, ...Array.from({ length: Math.max(0, minRows - existing.length) }, emptyRow)];
  });

  // A plan that was switched off after it was assigned stays selectable on its own row.
  const activeIds = new Set(plans.map((p) => p.id));
  const options: PlanOption[] = [
    ...plans,
    ...initialPlans
      .filter((p, i, all) => !activeIds.has(p.planId) && all.findIndex((x) => x.planId === p.planId) === i)
      .map((p) => ({
        id: p.planId,
        name: `${p.planName} (inactive)`,
        provider: "",
        monthlyPrice: p.monthlyPrice,
        currency: p.currency,
        sharedRatio: "",
        speedMbps: null,
      })),
  ];
  const optionById = new Map(options.map((o) => [o.id, o]));

  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addRow = () => setRows((rs) => [...rs, emptyRow()]);
  const removeRow = (key: string) => setRows((rs) => (rs.length > minRows ? rs.filter((r) => r.key !== key) : rs));
  const canRemove = rows.length > minRows;

  const chosen = rows.map((r) => optionById.get(r.planId)).filter((o): o is PlanOption => Boolean(o));
  const currencies = new Set(chosen.map((o) => o.currency.toUpperCase()));
  const total = chosen.reduce((sum, o) => sum + Math.round(o.monthlyPrice * 100), 0) / 100;

  return (
    <div className="space-y-3">
      <input type="hidden" name="plansSubmitted" value="1" />

      {rows.length === 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-dashed border-line px-4 py-3 text-xs text-text-muted">
          <Wifi className="size-4 shrink-0" />
          No plans on this account yet. Add one or more plans; each is billed every month.
        </div>
      )}

      {rows.map((row, index) => {
        const selected = row.kits.filter((k) => accountKits.includes(k));
        const coversAll = selected.length === 0 || selected.length === accountKits.length;
        // "All kits" shows every box ticked; unticking narrows the plan to the rest.
        const toggleKit = (kit: string) => {
          const current = new Set(coversAll ? accountKits : selected);
          if (current.has(kit)) current.delete(kit);
          else current.add(kit);
          if (current.size === 0) return; // a plan covers at least one kit
          update(row.key, { kits: current.size === accountKits.length ? [] : accountKits.filter((k) => current.has(k)) });
        };

        return (
          <div key={row.key} className="rounded-xl border border-line bg-surface-raised/40 p-3">
            <input type="hidden" name="planRowSubscriptionId" value={row.subscriptionId} />
            <input type="hidden" name="planRowKits" value={coversAll ? "" : selected.join("\n")} />

            <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
              <div className="flex-1">
                <Select
                  name="planRowPlanId"
                  value={row.planId}
                  onChange={(e) => update(row.key, { planId: e.target.value })}
                  aria-label={`Plan ${index + 1}`}
                  required
                >
                  <option value="">-- Select plan --</option>
                  {options.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({formatCurrency(p.monthlyPrice, p.currency)}/mo)
                    </option>
                  ))}
                </Select>
              </div>
              <div className="sm:w-44">
                <Input
                  name="planRowStaticIp"
                  value={row.staticIp}
                  onChange={(e) => update(row.key, { staticIp: e.target.value })}
                  placeholder="Static IP (optional)"
                  aria-label={`Static IP for plan ${index + 1}`}
                />
              </div>
              <button
                type="button"
                onClick={() => removeRow(row.key)}
                disabled={!canRemove}
                className="flex h-10 items-center justify-center rounded-xl px-2.5 text-text-muted hover:bg-red/10 hover:text-red disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-text-muted"
                aria-label={`Remove plan ${index + 1}`}
                title={canRemove ? "Remove plan" : "At least one plan is required"}
              >
                <Trash2 className="size-4" />
              </button>
            </div>

            {accountKits.length > 0 && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={() => update(row.key, { kitsOpen: !row.kitsOpen })}
                  className="flex items-center gap-1 text-xs text-text-muted hover:text-text-primary"
                  aria-expanded={row.kitsOpen}
                >
                  Covers:{" "}
                  <span className="font-medium text-text-secondary">
                    {coversAll ? `All kits (${accountKits.length})` : `${selected.length} of ${accountKits.length} kits`}
                  </span>
                  <ChevronDown className={`size-3.5 transition-transform ${row.kitsOpen ? "rotate-180" : ""}`} />
                </button>

                {row.kitsOpen && (
                  <div className="mt-2 rounded-lg border border-line-soft bg-surface p-2">
                    <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] text-text-muted">
                      <span>Untick the kits this plan doesn&apos;t cover.</span>
                      {!coversAll && (
                        <button type="button" onClick={() => update(row.key, { kits: [] })} className="text-accent-blue hover:underline">
                          All kits
                        </button>
                      )}
                    </div>
                    <div className="grid max-h-48 grid-cols-1 gap-0.5 overflow-y-auto sm:grid-cols-2">
                      {accountKits.map((kit) => {
                        const ship = kitLabel(kit);
                        return (
                          <label
                            key={kit}
                            className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-surface-raised"
                          >
                            <Checkbox checked={coversAll || selected.includes(kit)} onChange={() => toggleKit(kit)} />
                            <span className="font-mono text-text-secondary">{kit}</span>
                            {ship && <span className="truncate text-text-muted">· {ship}</span>}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={addRow}
          className="flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-xs font-medium text-text-secondary hover:bg-surface-raised"
        >
          <Plus className="size-3.5" />
          Add plan
        </button>
        {chosen.length > 1 && currencies.size === 1 && (
          <p className="text-xs text-text-muted">
            {chosen.length} plans ·{" "}
            <span className="font-medium text-text-primary">{formatCurrency(total, chosen[0].currency)}/mo</span> in total
          </p>
        )}
        {currencies.size > 1 && (
          <p className="text-xs text-red">All plans on one account must use the same currency.</p>
        )}
      </div>
    </div>
  );
}

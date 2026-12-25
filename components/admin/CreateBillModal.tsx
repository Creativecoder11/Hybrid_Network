"use client";

import { startTransition, useActionState, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronDown, CreditCard, RefreshCw, User as UserIcon } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Label } from "@/components/ui/Label";
import { Button } from "@/components/ui/Button";
import { currentPeriodMonth, periodInputValue } from "@/lib/usage/period";
import { dateInputValue } from "@/lib/utils/timezone";
import { Checkbox } from "@/components/ui/Checkbox";
import { createInvoiceAction, previewInvoiceAction } from "@/lib/actions/invoices";
import type { ActionState } from "@/lib/actions/customers";
import type { BillableCustomerOption, BillingPreview } from "@/lib/types/billing";
import { formatCurrency, formatDate } from "@/lib/utils/format";

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: "DRAFT", label: "Draft" },
  { value: "DUE", label: "Due" },
  { value: "PAID", label: "Paid" },
  { value: "OVERDUE", label: "Overdue" },
  { value: "CANCELLED", label: "Cancelled" },
];

type PreviewState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; preview: BillingPreview };

function VesselBreakdown({ preview }: { preview: BillingPreview }) {
  return (
    <div className="space-y-3">
      {preview.vessels.map((v) => (
        <div key={v.vesselId || "account"} className="rounded-xl border border-line bg-surface-raised px-4 py-3">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-text-primary">{v.vesselName}</p>
              <p className="text-xs text-text-muted">
                {v.planName} ·{" "}
                {v.usedGB === null
                  ? "no usage recorded"
                  : `${v.usedGB.toFixed(2)} GB used${v.dataAllowanceGB === null ? "" : ` of ${v.dataAllowanceGB} GB`}`}
                {v.usedVoiceMin > 0 ? ` · ${v.usedVoiceMin} voice min` : ""}
              </p>
            </div>
            <p className="shrink-0 text-sm font-semibold text-text-primary">{formatCurrency(v.subtotal, preview.currency)}</p>
          </div>
          <ul className="mt-2 space-y-1 border-t border-line-soft pt-2">
            {v.lines.map((line) => (
              <li key={line.description} className="flex justify-between gap-4 text-xs text-text-secondary">
                <span>{line.description}</span>
                <span className="shrink-0">{formatCurrency(line.amount, preview.currency)}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function CreateBillModal({
  customers,
  onClose,
}: {
  customers: BillableCustomerOption[];
  onClose: () => void;
}) {
  const [state, formAction, isPending] = useActionState<ActionState, FormData>(createInvoiceAction, undefined);

  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<BillableCustomerOption | null>(null);
  const [vesselId, setVesselId] = useState("");
  const [month, setMonth] = useState(() => periodInputValue(currentPeriodMonth()));
  const [dueDate, setDueDate] = useState(() => dateInputValue(14));
  const [status, setStatus] = useState("DRAFT");
  const [override, setOverride] = useState(false);
  const [overrideAmount, setOverrideAmount] = useState("");
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [result, setResult] = useState<PreviewState>({ status: "idle" });
  const latestRequest = useRef(0);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return customers.slice(0, 8);
    return customers.filter((c) => c.label.toLowerCase().includes(needle)).slice(0, 8);
  }, [search, customers]);

  async function calculate(customer: BillableCustomerOption, vessel: string, monthValue: string) {
    const request = ++latestRequest.current;
    // The numbers are about to change, so earlier decisions about them lapse.
    setOverride(false);
    setOverrideAmount("");
    setAllowDuplicate(false);
    if (!monthValue) {
      setResult({ status: "error", error: "Choose a billing period." });
      return;
    }
    setResult({ status: "loading" });
    let next: PreviewState;
    try {
      const res = await previewInvoiceAction({
        customerId: customer.id,
        accountId: customer.accountId,
        vesselId: vessel || null,
        periodMonth: monthValue.replace("-", ""),
      });
      next = "error" in res ? { status: "error", error: res.error } : { status: "ready", preview: res.preview };
    } catch {
      next = { status: "error", error: "The bill could not be calculated. Try again." };
    }
    // Ignore an answer for a customer, vessel or month that was changed meanwhile.
    if (request === latestRequest.current) setResult(next);
  }

  function pickCustomer(c: BillableCustomerOption) {
    setSelected(c);
    setSearch(c.label);
    setOpen(false);
    setVesselId("");
    void calculate(c, "", month);
  }

  function clearCustomer(nextSearch: string) {
    latestRequest.current++;
    setSelected(null);
    setSearch(nextSearch);
    setResult({ status: "idle" });
    setOpen(true);
  }

  const preview = result.status === "ready" ? result.preview : null;
  const duplicates = preview?.vessels.filter((v) => v.alreadyBilledIn.length > 0) ?? [];
  const subtotal = override ? Number(overrideAmount) || 0 : (preview?.subtotal ?? 0);
  const tax = Math.round(subtotal * (preview?.taxRate ?? 0)) / 100;
  const canSubmit =
    preview !== null && (duplicates.length === 0 || allowDuplicate) && (!override || overrideAmount.trim() !== "");

  return (
    <Modal
      open
      onClose={onClose}
      title="Create New Bill"
      description="Calculated from each vessel's plan and its usage for the billing period"
      size="lg"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="bill-form" loading={isPending} disabled={!canSubmit}>
            Create Bill
          </Button>
        </>
      }
    >
      <form
        id="bill-form"
        className="space-y-5"
        // Submitted by hand: a form `action` resets the checkboxes and selects
        // after an error, out of step with the calculated total on screen.
        onSubmit={(e) => {
          e.preventDefault();
          const formData = new FormData(e.currentTarget);
          startTransition(() => formAction(formData));
        }}
      >
        <input type="hidden" name="customerId" value={selected?.id ?? ""} />
        <input type="hidden" name="customerAccountId" value={selected?.accountId ?? ""} />
        <input type="hidden" name="vesselId" value={vesselId} />
        <input type="hidden" name="periodMonth" value={month.replace("-", "")} />
        <input type="hidden" name="expectedSubtotal" value={preview?.subtotal ?? ""} />

        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-accent-green">Customer</p>
          <Label required htmlFor="bill-customer">
            Find Customer Account
          </Label>
          <div className="relative">
            <Input
              id="bill-customer"
              icon={<UserIcon className="size-4" />}
              placeholder="Search by name or account number..."
              autoComplete="off"
              value={search}
              onFocus={() => setOpen(true)}
              onChange={(e) => clearCustomer(e.target.value)}
            />
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-text-muted" />
            {open && filtered.length > 0 && (
              <div className="absolute z-20 mt-1.5 w-full overflow-hidden rounded-xl border border-line bg-surface-raised shadow-xl">
                {filtered.map((c) => (
                  <button
                    key={c.accountId}
                    type="button"
                    onClick={() => pickCustomer(c)}
                    className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-sm text-text-primary hover:bg-surface"
                  >
                    <span>{c.label}</span>
                    <span className="text-xs text-text-muted">
                      {c.vessels.length > 0 ? `${c.vessels.length} vessel${c.vessels.length === 1 ? "" : "s"} · ` : ""}
                      {c.planLabel}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {selected && (
            <div className="mt-3 flex items-center justify-between rounded-xl border border-line bg-surface-raised px-4 py-3">
              <div className="flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-full bg-accent-green/15 text-accent-green">
                  <UserIcon className="size-5" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-text-primary">{selected.label.replace(/\s*\(.*\)$/, "")}</p>
                  <p className="flex items-center gap-1.5 text-xs text-text-muted">
                    {selected.customerCode && <span>{selected.customerCode}</span>}
                    <span>· Customer since {formatDate(selected.customerSince)}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => clearCustomer("")}
                className="text-xs font-medium text-accent-green hover:underline"
              >
                Change Customer
              </button>
            </div>
          )}
        </div>

        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-accent-green">Bill Details</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {selected && selected.vessels.length > 0 && (
              <div className="sm:col-span-2">
                <Label htmlFor="bill-vessel">What to bill</Label>
                <Select
                  id="bill-vessel"
                  value={vesselId}
                  onChange={(e) => {
                    setVesselId(e.target.value);
                    void calculate(selected, e.target.value, month);
                  }}
                >
                  <option value="">
                    {selected.vessels.length === 1
                      ? "The account's vessel"
                      : `All ${selected.vessels.length} vessels with a plan, on one bill`}
                  </option>
                  {selected.vessels.map((v) => (
                    <option key={v.vesselId} value={v.vesselId}>
                      {v.vesselName || v.vesselId} only · {v.planName} ({formatCurrency(v.monthlyPrice, v.currency)}/mo,{" "}
                      {v.planSpecLabel})
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div>
              <Label required htmlFor="bill-period">
                Billing Period
              </Label>
              <Input
                id="bill-period"
                type="month"
                value={month}
                onChange={(e) => {
                  setMonth(e.target.value);
                  if (selected) void calculate(selected, vesselId, e.target.value);
                }}
                required
              />
            </div>
            <div>
              <Label required htmlFor="bill-due">
                Due Date
              </Label>
              <Input id="bill-due" name="dueDate" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
            </div>
            <div>
              <Label required htmlFor="bill-status">
                Bill Status
              </Label>
              <Select id="bill-status" name="status" value={status} onChange={(e) => setStatus(e.target.value)}>
                {STATUS_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        </div>

        {selected && (
          <div aria-live="polite">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-accent-green">Charges by vessel</p>
              <button
                type="button"
                onClick={() => void calculate(selected, vesselId, month)}
                disabled={result.status === "loading"}
                className="flex items-center gap-1.5 text-xs font-medium text-accent-green hover:underline disabled:opacity-50"
              >
                <RefreshCw className="size-3.5" />
                Recalculate
              </button>
            </div>
            {result.status === "loading" && (
              <p className="rounded-xl border border-line px-4 py-6 text-center text-xs text-text-muted">
                Reading usage and calculating…
              </p>
            )}
            {result.status === "error" && (
              <div className="rounded-xl border border-red/30 bg-red/10 px-3.5 py-2.5 text-xs text-red">{result.error}</div>
            )}
            {preview && (
              <div className="space-y-3">
                <VesselBreakdown preview={preview} />
                {preview.warnings.length > 0 && (
                  <ul className="space-y-1.5 rounded-xl border border-amber/30 bg-amber/10 px-3.5 py-2.5 text-xs text-amber">
                    {preview.warnings.map((w) => (
                      <li key={w} className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                        {w}
                      </li>
                    ))}
                  </ul>
                )}
                {duplicates.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-red/30 bg-red/10 px-3.5 py-2.5 text-xs text-red">
                    <p>
                      Already billed for this period:{" "}
                      {duplicates.map((v) => `${v.vesselName} (${v.alreadyBilledIn.join(", ")})`).join("; ")}
                    </p>
                    <label className="flex items-center gap-2 font-medium">
                      <Checkbox name="allowDuplicate" checked={allowDuplicate} onChange={(e) => setAllowDuplicate(e.target.checked)} />
                      Bill again
                    </label>
                  </div>
                )}
                <div className="rounded-xl border border-line px-4 py-3">
                  <label className="flex items-center gap-2 text-sm text-text-primary">
                    <Checkbox
                      name="manualOverride"
                      checked={override}
                      onChange={(e) => {
                        setOverride(e.target.checked);
                        setOverrideAmount(e.target.checked ? String(preview.subtotal) : "");
                      }}
                    />
                    Bill a different amount
                  </label>
                  {override && (
                    <div className="mt-3">
                      <Label required htmlFor="bill-override">
                        Amount before tax
                      </Label>
                      <Input
                        id="bill-override"
                        name="overrideAmount"
                        type="number"
                        min={0}
                        step="0.01"
                        icon={<CreditCard className="size-4" />}
                        value={overrideAmount}
                        onChange={(e) => setOverrideAmount(e.target.value)}
                        required
                      />
                      <p className="mt-1 text-[11px] text-text-muted">
                        Calculated: {formatCurrency(preview.subtotal, preview.currency)}. On an itemized bill the difference is
                        shown as “Manual adjustment”.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-between rounded-xl bg-gradient-to-r from-accent-green to-accent-blue px-5 py-4 text-white">
          <div>
            <p className="text-sm font-semibold">Total Bill</p>
            {preview && (
              <p className="text-xs text-white/80">
                {formatCurrency(subtotal, preview.currency)} + {preview.taxLabel} {preview.taxRate}%
              </p>
            )}
          </div>
          <p className="text-xl font-bold">{preview ? formatCurrency(subtotal + tax, preview.currency) : "--"}</p>
        </div>

        {state?.error && (
          <div className="rounded-xl border border-red/30 bg-red/10 px-3.5 py-2.5 text-xs text-red">{state.error}</div>
        )}
      </form>
    </Modal>
  );
}

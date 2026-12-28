import "server-only";
import { fromCents, roundCurrency, toCents } from "./money";

const GB = 1_000_000_000;

export type LineItem = {
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  amount: number;
  vesselId?: string;
  vesselName?: string;
  planId?: string | null;
  planName?: string;
  usageGB?: number | null;
};

export type ExtraLineItem = { description: string; quantity: number; unit: string; unitPrice: number };

/** One vessel's plan and its usage for the billing period. */
export type VesselBillingInput = {
  /** "" only for a legacy account-level plan that has no vessel. */
  vesselId: string;
  vesselName: string;
  planId: string | null;
  planName: string;
  monthlyPrice: number;
  additionalCost?: number;
  additionalCostLabel?: string;
  dataAllowanceGB: number | null;
  voiceMinutes: number | null;
  overageRatePerGB: number;
  overageRatePerMin: number;
  usedDataBytes: number;
  usedVoiceMin: number;
};

export type VesselCharges = { vesselId: string; lineItems: LineItem[]; subtotal: number };

/** null = bill the calculated amount. A number replaces the pre-tax total. */
export type ManualOverride = number | null;

const round2 = (n: number) => Math.round(n * 100) / 100;
const sumAmounts = (items: { amount: number }[]) => fromCents(items.reduce((sum, li) => sum + toCents(li.amount), 0));

/** Monthly fee plus data / voice overage for a single vessel. */
export function computeVesselCharges(v: VesselBillingInput): VesselCharges {
  const vesselLabel = v.vesselName || v.vesselId;
  const label = [vesselLabel, v.planName].filter(Boolean).join(" — ");
  const usedGB = v.usedDataBytes / GB;
  const tags = {
    vesselId: v.vesselId,
    vesselName: v.vesselName,
    planId: v.planId,
    planName: v.planName,
    usageGB: round2(usedGB),
  };

  const lineItems: LineItem[] = [
    {
      ...tags,
      description: `${label} — Monthly Subscription`,
      quantity: 1,
      unit: "month",
      unitPrice: v.monthlyPrice,
      amount: roundCurrency(v.monthlyPrice),
    },
  ];

  if (v.additionalCost && v.additionalCost > 0) {
    lineItems.push({
      ...tags,
      description: `${label} — ${v.additionalCostLabel || "Additional Cost"}`,
      quantity: 1,
      unit: "month",
      unitPrice: v.additionalCost,
      amount: roundCurrency(v.additionalCost),
    });
  }

  if (v.dataAllowanceGB !== null) {
    const overageGB = Math.max(0, usedGB - v.dataAllowanceGB);
    if (overageGB > 0.001 && v.overageRatePerGB > 0) {
      lineItems.push({
        ...tags,
        description: `${label} — Data Overage (${overageGB.toFixed(2)} GB over ${v.dataAllowanceGB} GB allowance)`,
        quantity: round2(overageGB),
        unit: "GB",
        unitPrice: v.overageRatePerGB,
        amount: roundCurrency(overageGB * v.overageRatePerGB),
      });
    }
  }

  if (v.voiceMinutes !== null) {
    const overageMin = Math.max(0, v.usedVoiceMin - v.voiceMinutes);
    if (overageMin > 0 && v.overageRatePerMin > 0) {
      lineItems.push({
        ...tags,
        description: `${label} — Voice Overage (${round2(overageMin)} min over ${v.voiceMinutes} min allowance)`,
        quantity: round2(overageMin),
        unit: "min",
        unitPrice: v.overageRatePerMin,
        amount: roundCurrency(overageMin * v.overageRatePerMin),
      });
    }
  }

  return { vesselId: v.vesselId, lineItems, subtotal: sumAmounts(lineItems) };
}

export const ADJUSTMENT_DESCRIPTION = "Manual adjustment";

/**
 * Makes line items add up to an amount an admin entered, keeping the itemized
 * vessel charges: the difference becomes one "Manual adjustment" line. A bill
 * with a single line is simply repriced. Re-applying replaces the earlier
 * adjustment instead of stacking another one.
 */
export function applySubtotalOverride<T extends LineItem>(items: T[], target: number): (T | LineItem)[] {
  const base = items.filter((li) => li.description !== ADJUSTMENT_DESCRIPTION);
  const amount = roundCurrency(target);
  if (base.length === 1) return [{ ...base[0], quantity: 1, unitPrice: amount, amount }];
  const difference = fromCents(toCents(amount) - toCents(sumAmounts(base)));
  if (difference === 0) return base;
  return [
    ...base,
    { description: ADJUSTMENT_DESCRIPTION, quantity: 1, unit: "", unitPrice: difference, amount: difference },
  ];
}

/** Line items for one or more vessels on a single invoice. */
export function computeInvoiceLineItems(params: {
  vessels: VesselBillingInput[];
  extraLineItems?: ExtraLineItem[];
  override?: ManualOverride;
}): { lineItems: LineItem[]; vessels: VesselCharges[]; calculatedSubtotal: number; subtotal: number } {
  const vessels = params.vessels.map(computeVesselCharges);
  const extras: LineItem[] = (params.extraLineItems ?? [])
    .filter((li) => li.description)
    .map((li) => ({ ...li, amount: roundCurrency(li.quantity * li.unitPrice) }));

  const calculated = [...vessels.flatMap((v) => v.lineItems), ...extras];
  const override = params.override ?? null;
  const lineItems = override === null ? calculated : applySubtotalOverride(calculated, override);
  return { lineItems, vessels, calculatedSubtotal: sumAmounts(calculated), subtotal: sumAmounts(lineItems) };
}

export function computeTax(subtotal: number, taxRate: number): { taxAmount: number; total: number } {
  const taxAmount = roundCurrency(subtotal * (taxRate / 100));
  return { taxAmount, total: roundCurrency(subtotal + taxAmount) };
}

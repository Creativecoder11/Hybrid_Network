import { roundCurrency } from "./money";

// Reads the per-vessel breakdown back out of stored invoice line items. Pure,
// so the PDF, admin pages and portal all show the same figures.

type StoredLine = {
  description: string;
  amount?: number | null;
  vesselId?: string | null;
  vesselName?: string | null;
  planName?: string | null;
  usageGB?: number | null;
};

export type InvoiceVesselSummary = {
  vesselId: string;
  vesselName: string;
  planName: string;
  usageGB: number | null;
  amount: number;
};

/** One row per vessel, in invoice order. Empty for CDR and pre-vessel invoices. */
export function summarizeInvoiceVessels(lineItems: StoredLine[]): InvoiceVesselSummary[] {
  const byVessel = new Map<string, InvoiceVesselSummary>();
  for (const li of lineItems) {
    if (!li.vesselId) continue;
    const row = byVessel.get(li.vesselId) ?? {
      vesselId: li.vesselId,
      vesselName: li.vesselName || li.vesselId,
      planName: li.planName ?? "",
      usageGB: li.usageGB ?? null,
      amount: 0,
    };
    row.amount = roundCurrency(row.amount + (li.amount ?? 0));
    byVessel.set(li.vesselId, row);
  }
  return Array.from(byVessel.values());
}

/** "Plan A", or "Plan A +2" when several different plans are involved. */
export function planLabel(names: (string | null | undefined)[]): string {
  const unique = Array.from(new Set(names.filter((n): n is string => Boolean(n))));
  if (unique.length === 0) return "";
  return unique.length === 1 ? unique[0] : `${unique[0]} +${unique.length - 1}`;
}

/** Plan and usage of an invoice as it was billed; null when it has no vessel lines. */
export function invoiceVesselHeadline(lineItems: StoredLine[]): { planName: string; usageGB: number } | null {
  const vessels = summarizeInvoiceVessels(lineItems);
  if (vessels.length === 0) return null;
  return {
    planName: planLabel(vessels.map((v) => v.planName)),
    usageGB: Math.round(vessels.reduce((sum, v) => sum + (v.usageGB ?? 0), 0) * 100) / 100,
  };
}

import "server-only";
import { isValidObjectId } from "mongoose";
import { CustomerAccount } from "@/models/CustomerAccount";
import { Subscription } from "@/models/Subscription";
import { UsageRecord } from "@/models/UsageRecord";
import { Invoice } from "@/models/Invoice";
import { Settings } from "@/models/Settings";
import type { ServicePlanDoc } from "@/models/ServicePlan";
import { computeVesselCharges, type VesselBillingInput } from "@/lib/billing/calc";
import { aggregateAccountPeriod, resolveVesselUsage, sumUsage, toGB } from "@/lib/usage/aggregate";
import { syncAccountUsage } from "@/lib/usage/sync";
import { periodBounds } from "@/lib/usage/period";
import { formatDate } from "@/lib/utils/format";
import type { BillingPreview } from "@/lib/types/billing";

// Works out what an account's vessels owe for a month. The Create Bill preview
// and the invoice itself both come from here, so they can't disagree.

export type BillingQuote = {
  customerId: string;
  accountId: string;
  accountNumber: string;
  currency: string;
  taxRate: number;
  taxLabel: string;
  vessels: VesselBillingInput[];
  /** Set only when exactly one subscription is billed. */
  subscriptionId: string | null;
  preview: BillingPreview;
};

type PopulatedPlan = ServicePlanDoc & { _id: { toString(): string } };

export async function buildBillingQuote(params: {
  customerId: string;
  accountId: string;
  /** null bills every vessel on the account that has an active plan. */
  vesselId: string | null;
  periodMonth: string;
  syncMaxAgeMs: number;
}): Promise<{ quote: BillingQuote } | { error: string }> {
  const { customerId, accountId, vesselId, periodMonth } = params;
  if (!isValidObjectId(accountId) || !isValidObjectId(customerId)) return { error: "Customer Account not found." };
  const account = await CustomerAccount.findOne({ _id: accountId, customer: customerId })
    .select("accountNumber starlinkVesselIds")
    .lean();
  if (!account) return { error: "Customer Account not found." };

  const accountVesselIds = (account.starlinkVesselIds ?? []).filter(Boolean);
  if (vesselId && !accountVesselIds.includes(vesselId)) {
    return { error: `Vessel ${vesselId} is not linked to account ${account.accountNumber}.` };
  }

  const active = (
    await Subscription.find({ customerAccount: account._id, status: "ACTIVE" }).sort({ createdAt: -1 }).populate("plan").lean()
  ).map((s) => ({ ...s, plan: s.plan as unknown as PopulatedPlan | null }));

  let billed = accountVesselIds
    .filter((id) => !vesselId || id === vesselId)
    .flatMap((id) => active.find((s) => s.vesselId === id && s.plan) ?? []);
  // Accounts whose plan predates vessels (e.g. non-Starlink services) stay billable.
  if (billed.length === 0 && !vesselId) billed = active.filter((s) => !s.vesselId && s.plan).slice(0, 1);
  if (billed.length === 0) {
    return {
      error: vesselId
        ? "This vessel has no active plan. Assign one on the customer's Vessels & Plans tab first."
        : `Account ${account.accountNumber} has no vessel with an active plan to bill.`,
    };
  }

  const currencies = Array.from(new Set(billed.map((s) => s.plan!.currency ?? "USD")));
  if (currencies.length > 1) {
    return { error: `These vessels' plans use different currencies (${currencies.join(", ")}). Bill each vessel separately.` };
  }

  const billedVesselIds = billed.map((s) => s.vesselId).filter(Boolean);
  const syncResults = await syncAccountUsage({
    customerId,
    accountId,
    accountVesselIds,
    vesselIds: billedVesselIds,
    periodMonth,
    maxAgeMs: params.syncMaxAgeMs,
  });

  const [usageRows, settings, earlierInvoices] = await Promise.all([
    UsageRecord.find({ customer: customerId, customerAccount: account._id, periodMonth }).lean(),
    Settings.findOne({ key: "GLOBAL" }).select("taxRate taxLabel").lean(),
    Invoice.find({
      customer: customerId,
      periodMonth,
      status: { $ne: "CANCELLED" },
      $or: [{ "lineItems.vesselId": { $in: billedVesselIds } }, { subscription: { $in: billed.map((s) => s._id) } }],
    })
      .select("invoiceNumber lineItems.vesselId subscription")
      .lean(),
  ]);

  const warnings: string[] = [];
  const { end: periodEnd } = periodBounds(periodMonth);
  const vessels: VesselBillingInput[] = [];
  const previewVessels: BillingPreview["vessels"] = [];

  for (const s of billed) {
    const plan = s.plan!;
    const id = s.vesselId ?? "";
    const usage = id
      ? resolveVesselUsage(usageRows, id, accountVesselIds)
      : usageRows.length > 0
        ? aggregateAccountPeriod(usageRows)
        : null;
    const input: VesselBillingInput = {
      vesselId: id,
      vesselName: s.vesselName ?? "",
      planId: plan._id.toString(),
      planName: plan.name,
      monthlyPrice: plan.monthlyPrice,
      additionalCost: plan.additionalCost ?? 0,
      additionalCostLabel: plan.additionalCostLabel ?? "",
      dataAllowanceGB: plan.dataAllowanceGB ?? null,
      voiceMinutes: plan.voiceMinutes ?? null,
      overageRatePerGB: plan.overageRatePerGB ?? 0,
      overageRatePerMin: plan.overageRatePerMin ?? 0,
      usedDataBytes: usage?.volumeDataBytes ?? 0,
      usedVoiceMin: usage?.volumeMin ?? 0,
    };
    vessels.push(input);

    const label = input.vesselName || id || `Account ${account.accountNumber}`;
    const sync = syncResults.find((r) => r.vesselId === id);
    if (!usage) {
      warnings.push(`${label}: no usage is recorded for this period, so only the monthly fee is charged.`);
    } else if (sync?.status === "error") {
      warnings.push(`${label}: live usage couldn't be refreshed (${sync.error}). The last recorded usage is used.`);
    }
    if (s.startDate && new Date(s.startDate) >= periodEnd) {
      warnings.push(`${label}: ${plan.name} started on ${formatDate(s.startDate)}, after this period. Its current rates are used.`);
    }

    const charges = computeVesselCharges(input);
    const alreadyBilledIn = earlierInvoices
      .filter((inv) => inv.subscription?.toString() === s._id.toString() || (id && inv.lineItems.some((li) => li.vesselId === id)))
      .map((inv) => inv.invoiceNumber);
    previewVessels.push({
      vesselId: id,
      vesselName: label,
      planName: plan.name,
      dataAllowanceGB: input.dataAllowanceGB,
      usedGB: usage ? toGB(usage.volumeDataBytes) : null,
      usedVoiceMin: input.usedVoiceMin,
      lines: charges.lineItems.map(({ description, amount }) => ({ description, amount })),
      subtotal: charges.subtotal,
      alreadyBilledIn,
    });
  }

  if (!vesselId && billedVesselIds.length > 0) {
    const unplanned = accountVesselIds.filter((id) => !billedVesselIds.includes(id));
    if (unplanned.length > 0) {
      warnings.push(`Not billed, no plan assigned: ${unplanned.join(", ")}.`);
    }
  }
  if (accountVesselIds.length > 1) {
    const unattributed = sumUsage(usageRows.filter((r) => !r.vesselId));
    if (unattributed.volumeDataBytes > 0 || unattributed.volumeMin > 0) {
      warnings.push(
        `${toGB(unattributed.volumeDataBytes)} GB and ${unattributed.volumeMin} min of CDR usage isn't tied to a vessel and is not included. Enter it per vessel under Usage History if it should be billed.`
      );
    }
  }

  return {
    quote: {
      customerId,
      accountId,
      accountNumber: account.accountNumber,
      currency: currencies[0],
      taxRate: settings?.taxRate ?? 0,
      taxLabel: settings?.taxLabel ?? "GST",
      vessels,
      subscriptionId: billed.length === 1 ? billed[0]._id.toString() : null,
      preview: {
        currency: currencies[0],
        taxRate: settings?.taxRate ?? 0,
        taxLabel: settings?.taxLabel ?? "GST",
        vessels: previewVessels,
        subtotal: Math.round(previewVessels.reduce((sum, v) => sum + v.subtotal, 0) * 100) / 100,
        warnings,
      },
    },
  };
}

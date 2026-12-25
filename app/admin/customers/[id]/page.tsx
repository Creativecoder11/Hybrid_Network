import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { isValidObjectId } from "mongoose";
import { connectDB } from "@/lib/db/connect";
import { User, CUSTOMER_PROFILE_FILTER } from "@/models/User";
import { CustomerAccount } from "@/models/CustomerAccount";
import { Subscription } from "@/models/Subscription";
import { ServicePlan } from "@/models/ServicePlan";
import { UsageRecord } from "@/models/UsageRecord";
import { Invoice } from "@/models/Invoice";
import { CdrRecord } from "@/models/CdrRecord";
import { ActivityLog } from "@/models/ActivityLog";
import { getCurrentUser } from "@/lib/auth/dal";
import { toCustomerRow } from "@/lib/admin/customerRows";
import { lookupVesselName } from "@/lib/accounts/vessels";
import { planLabel } from "@/lib/billing/vesselLines";
import { aggregateByPeriod, effectiveDataBytes, resolveVesselUsage, toGB } from "@/lib/usage/aggregate";
import { currentPeriodMonth } from "@/lib/usage/period";
import { syncAccountUsage } from "@/lib/usage/sync";
import { CustomerDetailClient } from "@/components/admin/CustomerDetailClient";
import type {
  AccountVesselRow,
  ActivityLogRow,
  CdrRecordRow,
  CustomerAccountRow,
  CustomerDetail,
  InvoiceRow,
  PlanOption,
  PortalUserRow,
  SubscriptionRow,
  UsageHistoryRow,
  UsageTotalRow,
} from "@/lib/types/admin";

export const metadata: Metadata = {
  title: "Customer Detail | Hybrid Networks Admin",
};

export default async function CustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isValidObjectId(id)) notFound();
  const currentUser = await getCurrentUser();

  await connectDB();
  const customer = await User.findOne({ _id: id, ...CUSTOMER_PROFILE_FILTER }).lean();
  if (!customer) notFound();

  const [accounts, subs, usageRecords, invoices, cdrRecords, activity, allPlans, extraUsers] = await Promise.all([
    CustomerAccount.find({ customer: id }).sort({ createdAt: 1 }).lean(),
    Subscription.find({ customer: id }).populate("plan").sort({ createdAt: -1 }).lean(),
    UsageRecord.find({ customer: id }).sort({ periodMonth: -1 }).lean(),
    Invoice.find({ customer: id }).sort({ issueDate: -1 }).lean(),
    CdrRecord.find({ customer: id }).sort({ startCdr: -1 }).limit(200).lean(),
    ActivityLog.find({ targetCustomer: id }).sort({ createdAt: -1 }).limit(100).populate("actor").lean(),
    ServicePlan.find({ isActive: true }).sort({ name: 1 }).lean(),
    User.find({ role: "CUSTOMER", customerProfile: id }).sort({ createdAt: 1 }).lean(),
  ]);

  const accountNumberById = new Map(accounts.map((a) => [a._id.toString(), a.accountNumber]));
  const accountLabel = (accountId: unknown) => (accountId ? (accountNumberById.get(String(accountId)) ?? "") : "");

  type PlanLean = {
    _id: { toString(): string };
    name: string;
    provider: string;
    monthlyPrice: number;
    currency?: string | null;
    dataAllowanceGB?: number | null;
  };
  const planOf = (s: (typeof subs)[number] | undefined) => (s?.plan as unknown as PlanLean | null | undefined) ?? null;
  const activeSubs = subs.filter((s) => s.status === "ACTIVE");
  const currentPeriod = currentPeriodMonth();

  // Names saved with a plan, falling back to SLASH for vessels without one.
  const vesselNames = new Map<string, string>();
  for (const s of subs) {
    if (s.vesselId && s.vesselName && !vesselNames.has(s.vesselId)) vesselNames.set(s.vesselId, s.vesselName);
  }
  const unnamed = accounts.flatMap((a) => a.starlinkVesselIds ?? []).filter((v) => v && !vesselNames.has(v));
  await Promise.all(
    unnamed.map(async (vesselId) => {
      const name = await lookupVesselName(vesselId);
      if (name) vesselNames.set(vesselId, name);
    })
  );

  const invoiceCountByAccount = new Map<string, number>();
  for (const inv of invoices) {
    const key = inv.customerAccount?.toString();
    if (key) invoiceCountByAccount.set(key, (invoiceCountByAccount.get(key) ?? 0) + 1);
  }

  const accountRows: CustomerAccountRow[] = accounts.map((a) => {
    const accountId = a._id.toString();
    const vesselIds = (a.starlinkVesselIds ?? []).filter(Boolean);
    const accountUsage = usageRecords.filter((u) => u.customerAccount?.toString() === accountId && u.periodMonth === currentPeriod);
    const legacySub = activeSubs.find((s) => s.customerAccount?.toString() === accountId && !s.vesselId);
    const legacyPlan = planOf(legacySub);
    return {
      id: accountId,
      accountNumber: a.accountNumber,
      name: a.name ?? "",
      status: a.status ?? "ACTIVE",
      starlinkVesselIds: vesselIds,
      vessels: vesselIds.map((vesselId): AccountVesselRow => {
        const sub = activeSubs.find((s) => s.vesselId === vesselId && s.customerAccount?.toString() === accountId);
        const plan = planOf(sub);
        const usage = resolveVesselUsage(accountUsage, vesselId, vesselIds);
        return {
          accountId,
          accountNumber: a.accountNumber,
          vesselId,
          vesselName: vesselNames.get(vesselId) ?? "",
          planId: plan?._id.toString() ?? "",
          planName: plan?.name ?? "",
          monthlyPrice: plan?.monthlyPrice ?? 0,
          currency: plan?.currency ?? "USD",
          dataAllowanceGB: plan?.dataAllowanceGB ?? null,
          staticIp: sub?.staticIp ?? "",
          usedGB: usage ? toGB(usage.volumeDataBytes) : null,
        };
      }),
      slashAccountNumber: a.slashAccountNumber ?? "",
      iccids: a.iccids ?? [],
      cardName: a.cardName ?? "",
      allowedProductCodes: a.allowedProductCodes ?? [],
      alertEmails: a.alertEmails ?? [],
      notes: a.notes ?? "",
      accountPlan: legacyPlan
        ? { planId: legacyPlan._id.toString(), planName: legacyPlan.name, staticIp: legacySub?.staticIp ?? "" }
        : null,
      invoiceCount: invoiceCountByAccount.get(accountId) ?? 0,
      createdAt: (a.createdAt as Date | undefined)?.toISOString() ?? "",
    };
  });

  // Customer usage = the sum over every vessel on every account.
  const totalsByPeriod = aggregateByPeriod(usageRecords);
  const usageTotals: UsageTotalRow[] = Array.from(totalsByPeriod.entries())
    .map(([periodMonth, t]) => ({ periodMonth, dataGB: toGB(t.volumeDataBytes), voiceMin: t.volumeMin, sms: t.volumeMsg }))
    .sort((a, b) => b.periodMonth.localeCompare(a.periodMonth));

  // Keep the snapshots current without making the admin wait for SLASH.
  after(async () => {
    for (const a of accounts) {
      const accountVesselIds = (a.starlinkVesselIds ?? []).filter(Boolean);
      await syncAccountUsage({
        customerId: id,
        accountId: a._id.toString(),
        accountVesselIds,
        periodMonth: currentPeriod,
        maxAgeMs: 60 * 60 * 1000,
      });
    }
  });

  const now = new Date().getTime();
  const toPortalUser = (u: typeof customer, isPrimary: boolean): PortalUserRow => ({
    id: u._id.toString(),
    name: u.name,
    email: u.email,
    phone: u.phone ?? "",
    status: u.status,
    isPrimary,
    mustChangePassword: Boolean(u.mustChangePassword),
    tempPasswordExpiresAt: u.tempPasswordExpiresAt ? (u.tempPasswordExpiresAt as Date).toISOString() : null,
    invitationExpired:
      u.status === "INVITED" && Boolean(u.tempPasswordExpiresAt) && (u.tempPasswordExpiresAt as Date).getTime() < now,
    lastLoginAt: u.lastLoginAt ? (u.lastLoginAt as Date).toISOString() : null,
    accountAccessAll: u.accountAccessAll !== false,
    accountAccess: (u.accountAccess ?? []).map((x) => x.toString()),
    createdAt: (u.createdAt as Date | undefined)?.toISOString() ?? "",
  });
  const portalUsers: PortalUserRow[] = [toPortalUser(customer, true), ...extraUsers.map((u) => toPortalUser(u, false))];

  const detail: CustomerDetail = {
    ...toCustomerRow(customer, {
      accountNumbers: accounts.map((a) => a.accountNumber),
      planName: planLabel(activeSubs.map((s) => planOf(s)?.name)),
      usage: totalsByPeriod.get(currentPeriod) ?? null,
      starlinkVesselId: customer.starlinkVesselId || accounts[0]?.starlinkVesselIds?.[0] || null,
    }),
    mustChangePassword: Boolean(customer.mustChangePassword),
    tempPasswordExpiresAt: customer.tempPasswordExpiresAt ? (customer.tempPasswordExpiresAt as Date).toISOString() : null,
    subscriptions: subs.map(
      (s): SubscriptionRow => ({
        id: s._id.toString(),
        accountNumber: accountLabel(s.customerAccount),
        vesselId: s.vesselId ?? "",
        vesselName: s.vesselName || (vesselNames.get(s.vesselId ?? "") ?? ""),
        planName: (s.plan as unknown as { name: string } | null)?.name ?? "Unknown plan",
        planProvider: (s.plan as unknown as { provider: string } | null)?.provider ?? "",
        monthlyPrice: (s.plan as unknown as { monthlyPrice: number } | null)?.monthlyPrice ?? 0,
        currency: (s.plan as unknown as { currency: string } | null)?.currency ?? "USD",
        status: s.status,
        startDate: (s.startDate as Date | undefined)?.toISOString() ?? "",
        endDate: s.endDate ? (s.endDate as Date).toISOString() : null,
        staticIp: s.staticIp ?? "",
        terminalIds: s.terminalIds ?? [],
      })
    ),
  };

  const usageHistory: UsageHistoryRow[] = usageRecords.map((u) => ({
    accountId: u.customerAccount?.toString() ?? "",
    accountNumber: accountLabel(u.customerAccount),
    vesselId: u.vesselId ?? "",
    vesselName: vesselNames.get(u.vesselId ?? "") ?? "",
    periodMonth: u.periodMonth,
    volumeDataGB: toGB(effectiveDataBytes(u)),
    volumeMin: u.volumeMin ?? 0,
    volumeMsg: u.volumeMsg ?? 0,
    volumeInBundleGB: toGB(u.volumeInBundleBytes),
    volumeOutBundleGB: toGB(u.volumeOutBundleBytes),
    volumeTotalGB: toGB(u.volumeTotalBytes),
    consumptionMoney: u.consumptionMoney ?? 0,
    consumptionDataGB: toGB(u.consumptionDataBytes),
    consumptionMin: u.consumptionMin ?? 0,
    consumptionMsg: u.consumptionMsg ?? 0,
    source: u.source,
    currency: u.currency ?? "USD",
  }));

  const invoiceRows: InvoiceRow[] = invoices.map((inv) => ({
    id: inv._id.toString(),
    invoiceNumber: inv.invoiceNumber,
    accountNumber: inv.accountNumber || accountLabel(inv.customerAccount),
    periodMonth: inv.periodMonth,
    issueDate: (inv.issueDate as Date).toISOString(),
    dueDate: (inv.dueDate as Date).toISOString(),
    total: inv.total,
    currency: inv.currency ?? "USD",
    status: inv.status,
  }));

  const cdrRows: CdrRecordRow[] = cdrRecords.map((r) => ({
    id: r._id.toString(),
    cdrId: r.cdrId,
    accountNumber: accountLabel(r.customerAccount),
    productCode: r.prod ?? "",
    startCdr: r.startCdr ? (r.startCdr as Date).toISOString() : null,
    period: r.period,
    volumeDataGB: toGB(r.volumeDataBytes),
    volumeTotalGB: toGB(r.volumeTotalBytes),
    cardName: r.cardName ?? "",
    service: r.service ?? "",
    priceTotal: r.priceTotal ?? 0,
    currency: r.priceCurrency ?? "USD",
  }));

  const activityRows: ActivityLogRow[] = activity.map((a) => ({
    id: a._id.toString(),
    actorName: (a.actor as unknown as { name: string } | null)?.name ?? "System",
    action: a.action,
    meta: (a.meta as Record<string, unknown>) ?? {},
    createdAt: (a.createdAt as Date | undefined)?.toISOString() ?? "",
  }));

  const plans: PlanOption[] = allPlans.map((p) => ({
    id: p._id.toString(),
    name: p.name,
    provider: p.provider,
    monthlyPrice: p.monthlyPrice,
    currency: p.currency,
    sharedRatio: p.sharedRatio ?? "",
    speedMbps: p.speedMbps ?? null,
  }));

  return (
    <CustomerDetailClient
      customer={detail}
      accounts={accountRows}
      portalUsers={portalUsers}
      usageHistory={usageHistory}
      usageTotals={usageTotals}
      invoices={invoiceRows}
      cdrRecords={cdrRows}
      activity={activityRows}
      plans={plans}
      canDelete={currentUser?.role === "SUPER_ADMIN"}
    />
  );
}

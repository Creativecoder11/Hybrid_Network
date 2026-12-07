import type { Metadata } from "next";
import { notFound } from "next/navigation";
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
import { SupportTicket } from "@/models/SupportTicket";
import { getCurrentUser } from "@/lib/auth/dal";
import { toCustomerRow } from "@/lib/admin/customerRows";
import { CustomerDetailClient } from "@/components/admin/CustomerDetailClient";
import type {
  ActivityLogRow,
  CdrRecordRow,
  CustomerAccountRow,
  CustomerDetail,
  InvoiceRow,
  PlanOption,
  PortalUserRow,
  SubscriptionRow,
  UsageHistoryRow,
} from "@/lib/types/admin";
import type { TicketRow } from "@/lib/types/support";
import { toPlanOption } from "@/lib/plans/options";
import { listVessels } from "@/lib/starlink/vessels";
import { normalizePlanKits } from "@/lib/plans/accountPlans";
import { planMonthlyTotal } from "@/lib/plans/pricing";

export const metadata: Metadata = {
  title: "Customer Detail | Hybrid Networks Admin",
};

const GB = 1_000_000_000;
const toGB = (bytes: number | null | undefined) => Math.round(((bytes ?? 0) / GB) * 100) / 100;

type VesselInfo = { name: string; kits: string[] };

/**
 * Starlink vessel names and the kit serials on each, keyed by vessel id. The name follows the rest
 * of the admin (service-line nickname, else vessel name). Empty when nothing is linked or the SLASH
 * API can't be reached, so the page still renders with short vessel ids instead.
 */
async function loadVesselInfo(needed: boolean): Promise<Map<string, VesselInfo>> {
  if (!needed) return new Map();
  try {
    const vessels = await listVessels();
    return new Map(
      vessels.map((v) => [
        v.vesselId,
        { name: v.serviceLineNickname || v.vesselName, kits: v.userTerminals.map((t) => t.kitSerialNumber).filter(Boolean) },
      ])
    );
  } catch (err) {
    console.error("[admin] customer detail: Starlink vessel names unavailable:", err);
    return new Map();
  }
}

export default async function CustomerDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isValidObjectId(id)) notFound();
  const currentUser = await getCurrentUser();

  await connectDB();
  const customer = await User.findOne({ _id: id, ...CUSTOMER_PROFILE_FILTER }).lean();
  if (!customer) notFound();

  const [accounts, subs, usageRecords, invoices, cdrRecords, activity, allPlans, extraUsers, tickets] = await Promise.all([
    CustomerAccount.find({ customer: id }).sort({ createdAt: 1 }).lean(),
    Subscription.find({ customer: id }).populate("plan").sort({ createdAt: -1 }).lean(),
    UsageRecord.find({ customer: id }).sort({ periodMonth: -1 }).lean(),
    Invoice.find({ customer: id }).sort({ issueDate: -1 }).lean(),
    CdrRecord.find({ customer: id }).sort({ startCdr: -1 }).limit(200).lean(),
    ActivityLog.find({ targetCustomer: id }).sort({ createdAt: -1 }).limit(100).populate("actor").lean(),
    ServicePlan.find({ isActive: true }).sort({ name: 1 }).lean(),
    User.find({ role: "CUSTOMER", customerProfile: id }).sort({ createdAt: 1 }).lean(),
    SupportTicket.find({ customer: id })
      .sort({ createdAt: -1 })
      .populate("openedBy", "role")
      .populate("assignedTo", "name")
      .lean(),
  ]);

  const accountNumberById = new Map(accounts.map((a) => [a._id.toString(), a.accountNumber]));
  const accountKitsById = new Map(accounts.map((a) => [a._id.toString(), a.iccids ?? []]));
  const accountLabel = (accountId: unknown) => (accountId ? (accountNumberById.get(String(accountId)) ?? "") : "");

  type PopulatedPlan = {
    _id: { toString(): string };
    name: string;
    monthlyPrice: number;
    additionalCost?: number | null;
    currency?: string | null;
  };
  // Every active plan per account, oldest first (subs is sorted newest first).
  const activeSubsByAccount = new Map<string, (typeof subs)[number][]>();
  for (const s of [...subs].reverse()) {
    if (s.status !== "ACTIVE" || !s.customerAccount || !s.plan) continue;
    const key = s.customerAccount.toString();
    activeSubsByAccount.set(key, [...(activeSubsByAccount.get(key) ?? []), s]);
  }
  const invoiceCountByAccount = new Map<string, number>();
  for (const inv of invoices) {
    const key = inv.customerAccount?.toString();
    if (key) invoiceCountByAccount.set(key, (invoiceCountByAccount.get(key) ?? 0) + 1);
  }

  const vesselInfo = await loadVesselInfo(accounts.some((a) => (a.starlinkVesselIds ?? []).length > 0));

  const accountRows: CustomerAccountRow[] = accounts.map((a) => {
    const plans = (activeSubsByAccount.get(a._id.toString()) ?? []).map((s) => {
      const plan = s.plan as unknown as PopulatedPlan;
      return {
        subscriptionId: s._id.toString(),
        planId: plan._id.toString(),
        planName: plan.name,
        monthlyPrice: planMonthlyTotal(plan),
        currency: plan.currency ?? "USD",
        staticIp: s.staticIp ?? "",
        // Older plans stored every kit; show those as "all kits".
        kits: normalizePlanKits(s.terminalIds ?? [], a.iccids ?? []),
      };
    });
    // Put each of the account's kits next to the vessel it is on; the rest are listed after.
    const kits = a.iccids ?? [];
    const placed = new Set<string>();
    const linkedVessels = (a.starlinkVesselIds ?? []).map((vesselId) => {
      const info = vesselInfo.get(vesselId);
      const onVessel = info ? kits.filter((k) => info.kits.includes(k) && !placed.has(k)) : [];
      onVessel.forEach((k) => placed.add(k));
      return { vesselId, name: info?.name || null, kits: onVessel };
    });
    return {
      id: a._id.toString(),
      accountNumber: a.accountNumber,
      name: a.name ?? "",
      status: a.status ?? "ACTIVE",
      starlinkVesselIds: a.starlinkVesselIds ?? [],
      linkedVessels,
      otherKits: kits.filter((k) => !placed.has(k)),
      slashAccountNumber: a.slashAccountNumber ?? "",
      iccids: a.iccids ?? [],
      cardName: a.cardName ?? "",
      allowedProductCodes: a.allowedProductCodes ?? [],
      notes: a.notes ?? "",
      plans,
      invoiceCount: invoiceCountByAccount.get(a._id.toString()) ?? 0,
      createdAt: (a.createdAt as Date | undefined)?.toISOString() ?? "",
    };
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

  // The Edit Customer form manages the first account's newest plan.
  const firstAccountSubs = accounts[0] ? (activeSubsByAccount.get(accounts[0]._id.toString()) ?? []) : [];
  const firstAccountSub = firstAccountSubs.at(-1);
  const firstPlan = firstAccountSub?.plan as unknown as PopulatedPlan | undefined;
  const currentPeriod = (() => {
    const d = new Date();
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}`;
  })();

  const detail: CustomerDetail = {
    ...toCustomerRow(customer, {
      accountNumbers: accounts.map((a) => a.accountNumber),
      plan: firstPlan ? { planId: firstPlan._id.toString(), planName: firstPlan.name, staticIp: firstAccountSub?.staticIp ?? "" } : null,
      firstAccountPlans: accountRows[0]?.plans ?? [],
      planNames: accountRows.flatMap((a) => a.plans.map((p) => p.planName)),
      usage: usageRecords.find((u) => u.periodMonth === currentPeriod) ?? null,
      starlinkVesselIds: accounts[0]?.starlinkVesselIds ?? [],
      iccids: accounts[0]?.iccids ?? [],
    }),
    mustChangePassword: Boolean(customer.mustChangePassword),
    tempPasswordExpiresAt: customer.tempPasswordExpiresAt ? (customer.tempPasswordExpiresAt as Date).toISOString() : null,
    subscriptions: subs.map(
      (s): SubscriptionRow => ({
        id: s._id.toString(),
        accountNumber: accountLabel(s.customerAccount),
        planName: (s.plan as unknown as { name: string } | null)?.name ?? "Unknown plan",
        planProvider: (s.plan as unknown as { provider: string } | null)?.provider ?? "",
        monthlyPrice: planMonthlyTotal((s.plan as unknown as { monthlyPrice: number; additionalCost?: number } | null) ?? {}),
        currency: (s.plan as unknown as { currency: string } | null)?.currency ?? "USD",
        status: s.status,
        startDate: (s.startDate as Date | undefined)?.toISOString() ?? "",
        endDate: s.endDate ? (s.endDate as Date).toISOString() : null,
        staticIp: s.staticIp ?? "",
        // Active plans read against the account's current kits; ended ones keep what they covered.
        terminalIds:
          s.status === "ACTIVE" && s.customerAccount
            ? normalizePlanKits(s.terminalIds ?? [], accountKitsById.get(s.customerAccount.toString()) ?? [])
            : (s.terminalIds ?? []),
      })
    ),
  };

  const usageHistory: UsageHistoryRow[] = usageRecords.map((u) => ({
    accountId: u.customerAccount?.toString() ?? "",
    accountNumber: accountLabel(u.customerAccount),
    periodMonth: u.periodMonth,
    volumeDataGB: toGB(u.volumeDataBytes),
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

  const ticketRows: TicketRow[] = tickets.map((t) => {
    const opener = t.openedBy as unknown as { role: string } | null;
    const assignee = t.assignedTo as unknown as { _id: string; name: string } | null;
    return {
      id: t._id.toString(),
      ticketNumber: t.ticketNumber,
      customerId: id,
      customerName: customer.company || customer.name,
      customerCode: customer.customerId ?? "",
      category: t.category ?? "GENERAL",
      subject: t.subject,
      status: t.status,
      replyCount: t.replies?.length ?? 0,
      openedByAdmin: Boolean(opener && opener.role !== "CUSTOMER"),
      assignedToId: assignee?._id?.toString() ?? "",
      assignedToName: assignee?.name ?? "",
      createdAt: (t.createdAt as Date | undefined)?.toISOString() ?? "",
      updatedAt: (t.updatedAt as Date | undefined)?.toISOString() ?? "",
    };
  });

  const plans: PlanOption[] = allPlans.map(toPlanOption);

  return (
    <CustomerDetailClient
      customer={detail}
      accounts={accountRows}
      portalUsers={portalUsers}
      usageHistory={usageHistory}
      invoices={invoiceRows}
      cdrRecords={cdrRows}
      activity={activityRows}
      tickets={ticketRows}
      plans={plans}
      canDelete={currentUser?.role === "SUPER_ADMIN"}
    />
  );
}

import type { Metadata } from "next";
import { after } from "next/server";
import { connectDB } from "@/lib/db/connect";
import { ActivityLog } from "@/models/ActivityLog";
import { getPortalContext } from "@/lib/accounts/access";
import { syncOverdueStatuses } from "@/lib/billing/statusSync";
import {
  currentPeriodMonth,
  getServiceLinePlans,
  getUsageForPeriod,
  getVesselPlans,
  refreshAccountUsage,
  totalAllowanceGB,
} from "@/lib/portal/data";
import { getPaymentInfo, listAccountInvoices } from "@/lib/portal/billing";
import { listTerminals } from "@/lib/terminals/service";
import { OverviewClient } from "@/components/portal/OverviewClient";
import { NoAccountState } from "@/components/portal/NoAccountState";
import type { PortalActivityRow, PortalTerminalSummary } from "@/lib/types/portal";

export const metadata: Metadata = {
  title: "Overview | Hybrid Networks Portal",
};

export default async function PortalOverviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getPortalContext();
  if (!ctx.account) return <NoAccountState title="Overview" />;
  const account = ctx.account;

  const sp = await searchParams;
  const periodParam = typeof sp.period === "string" ? sp.period : "";
  const periodMonth = /^\d{6}$/.test(periodParam) ? periodParam : currentPeriodMonth();

  await syncOverdueStatuses();
  await connectDB();

  const [vesselPlans, usage, payment, latestBills, activityRaw, terminals, serviceLines] = await Promise.all([
    getVesselPlans(account, periodMonth),
    getUsageForPeriod(account.id, periodMonth),
    getPaymentInfo(account),
    listAccountInvoices(account, { limit: 5 }),
    // Billing / plan events for this account only; support tickets are
    // company-wide.
    ActivityLog.find({
      $or: [
        { targetAccount: account.id, action: { $in: ["INVOICE_SENT", "INVOICE_PAID", "PLAN_CHANGED"] } },
        { targetCustomer: ctx.profile.id, action: { $in: ["TICKET_CREATED", "TICKET_REPLIED", "TICKET_STATUS_CHANGED"] } },
      ],
    })
      .sort({ createdAt: -1 })
      .limit(6)
      .lean(),
    listTerminals({ accountIds: [account.id] }),
    getServiceLinePlans(account),
  ]);

  const online = terminals.filter((t) => t.live.onlineStatus === "ONLINE");
  const downlinks = online.map((t) => t.network.downlinkThroughputMbps).filter((v): v is number => v !== null);
  const terminalSummary: PortalTerminalSummary = {
    totalCount: terminals.length,
    activeCount: online.length,
    avgThroughputMbps: downlinks.length > 0 ? Math.round((downlinks.reduce((a, b) => a + b, 0) / downlinks.length) * 10) / 10 : null,
    terminals: terminals.map((t) => ({
      id: t.id,
      name: t.activation.displayName || t.identification.serialNumber,
      serialNumber: t.identification.serialNumber,
      onlineStatus: t.live.onlineStatus,
      statusReason: t.live.statusReason,
      lastSeenAt: t.live.lastSeenAt,
    })),
  };

  // Live Starlink usage for the current cycle, summed across the account's
  // vessels (only when every vessel reported it).
  const liveUsage = serviceLines.length > 0 && serviceLines.every((s) => s.usage)
    ? {
        totalGB: Math.round(serviceLines.reduce((sum, s) => sum + (s.usage?.billableGB ?? 0), 0) * 100) / 100,
        cycleStart: serviceLines[0].usage?.billingCycleStart ?? null,
        cycleEnd: serviceLines[0].usage?.billingCycleEnd ?? null,
        lastUpdatedAt: serviceLines[0].usage?.lastUpdatedAt ?? null,
      }
    : null;

  const lineByVessel = new Map(serviceLines.map((s) => [s.vesselId, s]));
  const terminalsByVessel = new Map<string, typeof terminals>();
  for (const t of terminals) {
    if (!t.sourceVesselId) continue;
    const list = terminalsByVessel.get(t.sourceVesselId) ?? [];
    list.push(t);
    terminalsByVessel.set(t.sourceVesselId, list);
  }

  const vessels = vesselPlans.map((v) => {
    const line = lineByVessel.get(v.vesselId);
    const vTerminals = v.vesselId ? (terminalsByVessel.get(v.vesselId) ?? []) : [];
    const onlineStatus =
      vTerminals.length === 0
        ? undefined
        : vTerminals.some((t) => t.live.onlineStatus === "ONLINE")
          ? ("ONLINE" as const)
          : vTerminals.some((t) => t.live.onlineStatus === "OFFLINE")
            ? ("OFFLINE" as const)
            : ("UNKNOWN" as const);
    return {
      ...v,
      vesselName: line?.displayName || v.vesselName,
      usedGB: liveUsage ? (line?.usage?.billableGB ?? v.usedGB) : v.usedGB,
      onlineStatus,
      terminalId: vTerminals[0]?.id ?? null,
    };
  });
  after(() => refreshAccountUsage(ctx.profile.id, account));

  const activity: PortalActivityRow[] = activityRaw.map((a) => ({
    id: a._id.toString(),
    action: a.action,
    meta: (a.meta as Record<string, unknown>) ?? {},
    createdAt: (a.createdAt as Date | undefined)?.toISOString() ?? "",
  }));

  return (
    <OverviewClient
      customerName={ctx.user.name}
      accountNumber={account.accountNumber}
      payment={payment}
      vessels={vessels}
      allowanceGB={totalAllowanceGB(vesselPlans)}
      usage={usage}
      liveUsage={liveUsage}
      periodMonth={periodMonth}
      terminalSummary={terminalSummary}
      latestBills={latestBills}
      activity={activity}
    />
  );
}

import type { Metadata } from "next";
import { after } from "next/server";
import { BarChart3, AlertTriangle } from "lucide-react";
import { getPortalContext } from "@/lib/accounts/access";
import {
  currentPeriodMonth,
  getDailyUsage,
  getHourlyUsage,
  getServiceLinePlans,
  getVesselLast24HoursUsage,
  getVesselPlans,
  refreshAccountUsage,
  totalAllowanceGB,
} from "@/lib/portal/data";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { LabeledProgress } from "@/components/ui/ProgressBar";
import { DailyUsageChart } from "@/components/portal/DailyUsageChart";
import { HourlyUsageChart } from "@/components/portal/HourlyUsageChart";
import { UsageRangeFilter } from "@/components/portal/UsageRangeFilter";
import { parseUsageRange } from "@/lib/portal/usageRange";
import { NoAccountState } from "@/components/portal/NoAccountState";
import { formatDate, formatDateTime } from "@/lib/utils/format";
import { getUsageTextClass, getUsageTone } from "@/lib/utils/usageTone";

export const metadata: Metadata = {
  title: "Usage | Hybrid Networks Portal",
};

export default async function PortalUsagePage({ searchParams }: { searchParams: Promise<{ range?: string | string[] }> }) {
  const range = parseUsageRange((await searchParams).range);
  const ctx = await getPortalContext();
  if (!ctx.account) return <NoAccountState title="Usage" />;
  const account = ctx.account;

  const [chart, serviceLines, vesselPlans, last24hByVessel] = await Promise.all([
    "hours" in range
      ? getHourlyUsage(account, range.hours).then((r) => ({ kind: "hourly" as const, ...r }))
      : getDailyUsage(account, range.days).then((r) => ({ kind: "daily" as const, ...r })),
    getServiceLinePlans(account),
    getVesselPlans(account, currentPeriodMonth()),
    getVesselLast24HoursUsage(account),
  ]);
  after(() => refreshAccountUsage(ctx.profile.id, account));

  const planByVessel = new Map(vesselPlans.map((v) => [v.vesselId, v.plan]));
  const reporting = serviceLines.filter((l) => l.usage);
  const accountUsedGB = reporting.reduce((sum, l) => sum + (l.usage?.billableGB ?? 0), 0);
  const accountAllowanceGB = totalAllowanceGB(vesselPlans);
  const accountLast24hGB =
    last24hByVessel.size > 0
      ? Math.round(Array.from(last24hByVessel.values()).reduce((sum, gb) => sum + gb, 0) * 100) / 100
      : null;

  const chartTotalGB = chart.kind === "hourly"
    ? chart.rows.reduce((sum, r) => sum + r.dataGB, 0)
    : chart.rows.reduce((sum, r) => sum + r.totalGB, 0);

  const hasStarlink = account.starlinkVesselIds.length > 0;

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xl font-bold text-text-primary">Usage</p>
        <p className="text-sm text-text-muted">
          Data usage for account <span className="font-mono">{account.accountNumber}</span>.
        </p>
      </div>

      {!hasStarlink && (
        <EmptyState icon={BarChart3} title="No usage data available" description="Usage appears here once a vessel is connected to this account." />
      )}

      {hasStarlink && (
        <>
          {reporting.length > 0 && (
            <Card className="p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-accent-green">Account total, current billing cycle</p>
                  <p className={`mt-1 text-2xl font-bold ${getUsageTextClass(accountUsedGB, accountAllowanceGB)}`}>
                    {accountUsedGB.toFixed(2)} GB
                  </p>
                  <p className="mb-3 text-xs text-text-muted">
                    {reporting.length === serviceLines.length
                      ? `Sum of ${serviceLines.length} vessel${serviceLines.length === 1 ? "" : "s"}`
                      : `Sum of the ${reporting.length} of ${serviceLines.length} vessels that reported usage`}
                  </p>
                </div>
                {accountLast24hGB !== null && (
                  <div className="rounded-xl border border-line bg-surface-raised px-3.5 py-2 text-right">
                    <p className="text-[11px] font-medium uppercase tracking-wide text-text-muted">Last 24 hrs</p>
                    <p className="text-lg font-bold text-accent-blue">~{accountLast24hGB.toFixed(2)} GB</p>
                  </div>
                )}
              </div>
              {accountAllowanceGB !== null && (
                <LabeledProgress
                  label="Of the combined plan allowance"
                  value={accountUsedGB}
                  max={Math.max(accountAllowanceGB, 0.01)}
                  displayValue={`${accountUsedGB.toFixed(2)} / ${accountAllowanceGB} GB`}
                  tone={getUsageTone(accountUsedGB, accountAllowanceGB)}
                />
              )}
            </Card>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {serviceLines.map((line) => {
              const plan = planByVessel.get(line.vesselId) ?? null;
              const allowance = plan?.dataAllowanceGB ?? null;
              const last24hGB = last24hByVessel.get(line.vesselId) ?? null;
              return (
              <Card key={line.vesselId} className="p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium uppercase tracking-wide text-accent-green">Current billing cycle</p>
                    <p className="mt-1 truncate text-sm font-semibold text-text-primary">{line.displayName}</p>
                    <p className="truncate text-xs text-text-muted">{plan?.planName ?? "No plan assigned"}</p>
                  </div>
                  {last24hGB !== null && (
                    <div
                      className="shrink-0 rounded-lg border border-line bg-surface-raised px-2.5 py-1.5 text-right"
                      title="Estimated from Starlink hourly connection speed over the last 24 hours"
                    >
                      <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">Last 24 hrs</p>
                      <p className="text-xs font-semibold text-accent-blue">~{last24hGB.toFixed(2)} GB</p>
                    </div>
                  )}
                </div>
                {line.usage ? (
                  <>
                    <p className={`mt-2 text-2xl font-bold ${getUsageTextClass(line.usage.billableGB, allowance)}`}>
                      {line.usage.billableGB.toFixed(2)} GB
                    </p>
                    <p className="text-xs text-text-muted">
                      {formatDate(line.usage.billingCycleStart)} – {formatDate(line.usage.billingCycleEnd)}
                    </p>
                    {plan && (
                      <div className="mt-3">
                        {allowance === null ? (
                          <p className="text-xs text-text-muted">Unlimited data</p>
                        ) : (
                          <LabeledProgress
                            label="Plan allowance"
                            value={line.usage.billableGB}
                            max={Math.max(allowance, 0.01)}
                            displayValue={`${line.usage.billableGB.toFixed(2)} / ${allowance} GB`}
                            tone={getUsageTone(line.usage.billableGB, allowance)}
                          />
                        )}
                      </div>
                    )}
                    <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <p className="text-text-muted">Priority</p>
                        <p className="font-medium text-text-primary">{line.usage.priorityGB.toFixed(2)} GB</p>
                      </div>
                      <div>
                        <p className="text-text-muted">Standard</p>
                        <p className="font-medium text-text-primary">{line.usage.standardGB.toFixed(2)} GB</p>
                      </div>
                      <div>
                        <p className="text-text-muted">Non-billable</p>
                        <p className="font-medium text-text-primary">{line.usage.nonBillableGB.toFixed(2)} GB</p>
                      </div>
                    </div>
                    {line.usage.lastUpdatedAt && (
                      <p className="mt-2 text-[11px] text-text-muted">Updated {formatDateTime(line.usage.lastUpdatedAt)}</p>
                    )}
                  </>
                ) : (
                  <p className="mt-3 text-xs text-text-muted">{line.error ?? "No usage data available for this cycle."}</p>
                )}
              </Card>
              );
            })}
          </div>

          <Card className="p-5">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-base font-semibold text-text-primary">Usage, last {range.label.replace(/^1 /, "")}</p>
                {chart.rows.length > 0 && (
                  <p className="mt-1 text-2xl font-bold text-text-primary">
                    {chart.kind === "hourly" ? "About " : ""}
                    {chartTotalGB.toFixed(2)} GB
                  </p>
                )}
                <p className="mt-1 text-xs text-text-muted">
                  {chart.kind === "hourly"
                    ? "All vessels combined, by hour in Sydney time. Estimated from connection speed, so it can differ from billed usage."
                    : "All vessels combined, by day (UTC). Includes non-billable data."}
                </p>
              </div>
              <UsageRangeFilter value={range.value} />
            </div>
            {chart.error && (
              <p className="mb-3 flex items-center gap-2 rounded-lg border border-amber/30 bg-amber/10 px-3 py-2 text-xs text-amber">
                <AlertTriangle className="size-3.5 shrink-0" />
                {chart.rows.length > 0 ? `Some service lines couldn't be loaded: ${chart.error}` : chart.error}
              </p>
            )}
            {chart.rows.length > 0 ? (
              chart.kind === "hourly" ? <HourlyUsageChart data={chart.rows} /> : <DailyUsageChart data={chart.rows} />
            ) : (
              !chart.error && <p className="py-8 text-center text-sm text-text-muted">No usage data available for this period.</p>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

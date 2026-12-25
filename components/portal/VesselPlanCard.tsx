import { AlertTriangle } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { LabeledProgress } from "@/components/ui/ProgressBar";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/utils/format";
import { getUsageTone } from "@/lib/utils/usageTone";
import type { PortalPlanInfo, PortalServiceLinePlan, PortalVesselPlan } from "@/lib/types/portal";

function gb(v: number): string {
  return `${Math.round(v * 100) / 100} GB`;
}

function planInclusions(plan: PortalPlanInfo): string[] {
  return [
    plan.dataAllowanceGB === null ? "Unlimited data" : `${plan.dataAllowanceGB} GB data`,
    plan.speedMbps ? `Up to ${plan.speedMbps} Mbps` : "",
    plan.voiceMinutes !== null ? `${plan.voiceMinutes} voice minutes` : "",
    plan.smsCount !== null ? `${plan.smsCount} SMS` : "",
    plan.sharedRatio ? `${plan.sharedRatio} shared` : "",
    plan.staticIp ? `Static IP ${plan.staticIp}` : "",
  ].filter(Boolean);
}

/** Service-line facts worth showing; anything the API left empty is skipped. */
function serviceDetails(line: PortalServiceLinePlan): [label: string, value: string][] {
  const rows: [string, string | null][] = [
    [
      "Billing cycle",
      line.billingCycleStart && line.billingCycleEnd
        ? `${formatDate(line.billingCycleStart)} – ${formatDate(line.billingCycleEnd)}`
        : null,
    ],
    ["Data allocated this cycle", line.allocatedDataGB ? gb(line.allocatedDataGB) : null],
    ["Priority data allowance", line.priorityDataGB ? gb(line.priorityDataGB) : null],
    ["Standard data allowance", line.standardDataGB ? gb(line.standardDataGB) : null],
    ["Data blocks", line.blockDataGB ? gb(line.blockDataGB) : null],
    ["Top-up data", line.topUpDataGB ? gb(line.topUpDataGB) : null],
    [
      "Overage",
      line.isOptedIntoOverage === null
        ? null
        : line.isOptedIntoOverage
          ? `Opted in${line.overageName ? ` (${line.overageName})` : ""}`
          : "Not opted in",
    ],
    ["Auto-renew", line.autoRenew === null ? null : line.autoRenew ? "Yes" : "No"],
    ["Service active since", line.currentActivationDate ? formatDate(line.currentActivationDate) : null],
    ["Scheduled end", line.subscriptionEndDate ? formatDate(line.subscriptionEndDate) : null],
    ["Usage last updated", line.usage?.lastUpdatedAt ? formatDateTime(line.usage.lastUpdatedAt) : null],
  ];
  return rows.filter((r): r is [string, string] => r[1] !== null);
}

/** One vessel: its Hybrid Networks plan and usage beside its Starlink service line. */
export function VesselPlanCard({
  vessel,
  line,
  fallbackName,
}: {
  vessel: PortalVesselPlan;
  line?: PortalServiceLinePlan;
  fallbackName: string;
}) {
  const { plan } = vessel;
  const name = line?.displayName || vessel.vesselName || vessel.vesselId || fallbackName;
  const usedGB = line?.usage?.billableGB ?? vessel.usedGB;
  const allowance = plan ? plan.dataAllowanceGB : null;
  const details = line ? serviceDetails(line) : [];

  return (
    <Card>
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
        <p className="min-w-0 break-words text-lg font-bold text-text-primary">
          {name}
          {line?.serviceLineNumber && <span className="font-medium text-text-secondary"> · {line.serviceLineNumber}</span>}
        </p>
        {line && line.serviceLineActive !== null && (
          <Badge tone={line.serviceLineActive ? "green" : "amber"}>{line.serviceLineActive ? "Active" : "Inactive"}</Badge>
        )}
      </div>

      {line?.error && (
        <p className="mx-5 mt-4 flex items-center gap-2 rounded-lg border border-amber/30 bg-amber/10 px-3 py-2 text-xs text-amber">
          <AlertTriangle className="size-3.5 shrink-0" />
          Some live details couldn&apos;t be loaded: {line.error}
        </p>
      )}

      <div className={details.length > 0 ? "grid lg:grid-cols-2 lg:divide-x lg:divide-line" : ""}>
        <div className="p-5">
          <p className="text-xs font-medium text-accent-green">Your plan</p>
          {plan ? (
            <>
              <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="text-base font-semibold text-text-primary">{plan.planName}</p>
                <p className="text-2xl font-bold text-text-primary">
                  {formatCurrency(plan.monthlyPrice, plan.currency)}
                  <span className="text-sm font-normal text-text-muted">/mo</span>
                </p>
              </div>
              <p className="mt-1 text-xs text-text-secondary">{planInclusions(plan).join(" · ")}</p>
            </>
          ) : (
            <p className="mt-1 text-sm text-text-muted">No plan is assigned to this vessel. Contact support to add one.</p>
          )}

          {usedGB !== null && (
            <div className="mt-6">
              {allowance !== null ? (
                <LabeledProgress
                  label="Data used"
                  value={usedGB}
                  max={Math.max(allowance, 0.01)}
                  displayValue={`${usedGB.toFixed(2)} / ${allowance} GB`}
                  tone={getUsageTone(usedGB, allowance)}
                />
              ) : (
                <p className="flex justify-between text-xs text-text-secondary">
                  Data used <span className="font-medium text-text-primary">{usedGB.toFixed(2)} GB</span>
                </p>
              )}
            </div>
          )}
          {plan?.startDate && <p className="mt-4 text-xs text-text-muted">On this plan since {formatDate(plan.startDate)}</p>}
        </div>

        {details.length > 0 && (
          <div className="border-t border-line p-5 lg:border-t-0">
            <p className="text-xs font-medium text-accent-green">Starlink service</p>
            <dl className="mt-1">
              {details.map(([label, value]) => (
                <div key={label} className="flex items-center justify-between gap-4 border-b border-line-soft py-2.5 last:border-0">
                  <dt className="text-xs text-text-muted">{label}</dt>
                  <dd className="text-right text-sm font-medium text-text-primary">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </div>
    </Card>
  );
}

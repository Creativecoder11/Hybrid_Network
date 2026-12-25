import type { Metadata } from "next";
import { Wifi } from "lucide-react";
import { getPortalContext } from "@/lib/accounts/access";
import { currentPeriodMonth, getServiceLinePlans, getVesselPlans } from "@/lib/portal/data";
import { EmptyState } from "@/components/ui/EmptyState";
import { NoAccountState } from "@/components/portal/NoAccountState";
import { VesselPlanCard } from "@/components/portal/VesselPlanCard";

export const metadata: Metadata = {
  title: "My Plans | Hybrid Networks Portal",
};

export default async function PortalPlansPage() {
  const ctx = await getPortalContext();
  if (!ctx.account) return <NoAccountState title="My Plans" />;

  const account = ctx.account;
  const [vessels, serviceLines] = await Promise.all([
    getVesselPlans(account, currentPeriodMonth()),
    getServiceLinePlans(account),
  ]);
  const lineByVessel = new Map(serviceLines.map((l) => [l.vesselId, l]));

  return (
    <div className="max-w-6xl space-y-6">
      <div>
        <p className="text-xl font-bold text-text-primary">My Plans</p>
        <p className="text-sm text-text-muted">
          Service plans on account <span className="font-mono">{account.accountNumber}</span>, one per vessel.
        </p>
      </div>

      {vessels.length === 0 && (
        <EmptyState icon={Wifi} title="No plans on this account" description="Contact support to get connected." />
      )}

      {vessels.map((v) => (
        <VesselPlanCard
          key={v.vesselId || "account"}
          vessel={v}
          line={lineByVessel.get(v.vesselId)}
          fallbackName={`Account ${account.accountNumber}`}
        />
      ))}
    </div>
  );
}

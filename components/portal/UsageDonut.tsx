"use client";

import { useEffect, useState } from "react";
import { PieChart, Pie, Cell } from "recharts";
import { getUsageHexColor, getUsageTextClass } from "@/lib/utils/usageTone";

export function UsageDonut({
  usedGB,
  allowanceGB,
}: {
  usedGB: number;
  allowanceGB: number | null;
}) {
  const hasAllowance = allowanceGB !== null && allowanceGB > 0;
  const targetPct = hasAllowance
    ? Math.min(100, (usedGB / allowanceGB) * 100)
    : usedGB > 0
      ? 100
      : 0;

  // Start at 0 on first paint so the ring visibly animates to the target value.
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const displayPct = mounted ? targetPct : 0;
  const data = [
    { name: "used", value: displayPct },
    { name: "remaining", value: Math.max(0, 100 - displayPct) },
  ];

  const barColor = hasAllowance ? getUsageHexColor(usedGB, allowanceGB) : "#4ADE80";
  const textTone = hasAllowance ? getUsageTextClass(usedGB, allowanceGB) : "text-accent-green";

  return (
    <div className="relative flex size-36 shrink-0 items-center justify-center">
      <PieChart width={144} height={144}>
        <defs>
          <linearGradient id="usageRingUnlimited" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#4ADE80" />
            <stop offset="100%" stopColor="#38BDF8" />
          </linearGradient>
        </defs>
        <Pie
          data={data}
          dataKey="value"
          cx="50%"
          cy="50%"
          innerRadius={52}
          outerRadius={68}
          startAngle={90}
          endAngle={-270}
          stroke="none"
          cornerRadius={displayPct > 0 && displayPct < 100 ? 6 : 0}
          isAnimationActive={true}
          animationBegin={0}
          animationDuration={850}
          animationEasing="ease-out"
        >
          <Cell fill={hasAllowance ? barColor : "url(#usageRingUnlimited)"} />
          <Cell fill="#1A1F27" />
        </Pie>
      </PieChart>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        {hasAllowance ? (
          <>
            <span className={`text-xl font-bold ${textTone}`}>{targetPct.toFixed(0)}%</span>
            <span className="text-[10px] text-text-muted">of allowance</span>
          </>
        ) : (
          <>
            <span className={`text-lg font-bold ${usedGB > 0 ? textTone : "text-text-primary"}`}>
              {usedGB.toFixed(1)}
            </span>
            <span className="text-[10px] text-text-muted">GB used</span>
          </>
        )}
      </div>
    </div>
  );
}

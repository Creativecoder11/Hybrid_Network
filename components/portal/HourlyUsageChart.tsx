"use client";

import { formatInTimeZone } from "date-fns-tz";
import { ResponsiveContainer, BarChart, CartesianGrid, XAxis, YAxis, Tooltip, Bar } from "recharts";
import type { PortalHourlyUsageRow } from "@/lib/types/portal";
import { APP_TIMEZONE } from "@/lib/utils/timezone";

const hourLabel = (iso: string) => formatInTimeZone(new Date(iso), APP_TIMEZONE, "HH:mm");

// Estimated data per hour, in Sydney time.
export function HourlyUsageChart({ data }: { data: PortalHourlyUsageRow[] }) {
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#232A33" vertical={false} />
          <XAxis dataKey="hour" tickFormatter={hourLabel} tick={{ fontSize: 11, fill: "#9CA3AF" }} axisLine={{ stroke: "#232A33" }} minTickGap={12} />
          <YAxis tick={{ fontSize: 11, fill: "#9CA3AF" }} axisLine={false} tickLine={false} unit=" GB" width={64} />
          <Tooltip
            contentStyle={{ background: "#161B22", border: "1px solid #232A33", borderRadius: 8, fontSize: 12 }}
            labelStyle={{ color: "#F3F4F6" }}
            labelFormatter={(hour) => formatInTimeZone(new Date(String(hour)), APP_TIMEZONE, "d MMM, HH:mm")}
            formatter={(value) => [`${Number(value).toFixed(2)} GB`, "Estimated data"]}
          />
          <Bar dataKey="dataGB" fill="#4ADE80" radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

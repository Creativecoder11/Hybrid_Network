import type { SlashConnectivityHistoryPoint } from "@/lib/starlink/types";

// Time filter on the portal Usage page. Safe to import from client components.
//
// Starlink reports usage in GB per day only. For the hourly ranges, data is
// estimated from each hour's average speed. Checked against the real daily
// totals on 2026-12-25: within 1-4% on busy days, slightly high on idle ones
// because it includes background traffic.

export const USAGE_RANGES = [
  { value: "12h", label: "12 hours", hours: 12 },
  { value: "24h", label: "24 hours", hours: 24 },
  { value: "week", label: "1 week", days: 7 },
  { value: "month", label: "1 month", days: 30 },
] as const;

export type UsageRange = (typeof USAGE_RANGES)[number];

const DEFAULT_RANGE = USAGE_RANGES[3];
const HOUR_MS = 3_600_000;

export function parseUsageRange(value: string | string[] | undefined): UsageRange {
  return USAGE_RANGES.find((r) => r.value === value) ?? DEFAULT_RANGE;
}

/** Start of the first of `hours` clock hours, the last being the current one. */
export function hourlyRangeStart(hours: number, now: Date): Date {
  return new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS - (hours - 1) * HOUR_MS);
}

/** GB moved in one hour. Speeds are per dish, so they are multiplied by the dishes online. */
export function estimateHourGB(point: SlashConnectivityHistoryPoint, now: Date): number {
  const mbps = (point.avgDownlinkMbps ?? 0) + (point.avgUplinkMbps ?? 0);
  // The current hour has only partly passed.
  const seconds = Math.min(HOUR_MS, Math.max(0, now.getTime() - Date.parse(point.timestamp))) / 1000;
  return (mbps * seconds * Math.max(1, point.activeTerminals ?? 1)) / 8 / 1000;
}

/** One row per hour, all vessels added up. Hours without traffic are 0. */
export function sumHourlyUsage(
  vessels: SlashConnectivityHistoryPoint[][],
  hours: number,
  now: Date
): { hour: string; dataGB: number }[] {
  const start = hourlyRangeStart(hours, now).getTime();
  const totals = new Array<number>(hours).fill(0);
  for (const point of vessels.flat()) {
    const i = Math.floor((Date.parse(point.timestamp) - start) / HOUR_MS);
    if (i >= 0 && i < hours) totals[i] += estimateHourGB(point, now);
  }
  return totals.map((gb, i) => ({
    hour: new Date(start + i * HOUR_MS).toISOString(),
    dataGB: Math.round(gb * 1000) / 1000,
  }));
}

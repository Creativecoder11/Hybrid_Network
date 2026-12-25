import "server-only";
import { starlinkFetch } from "./client";
import { validateSlashResponse } from "./validate";
import { slashVesselConnectivityHistoryResponseSchema, slashVesselConnectivityStatusResponseSchema } from "./schemas";
import type {
  SlashConnectivityHistoryPoint,
  SlashVesselConnectivityHistoryResponse,
  SlashVesselConnectivityStatusResponse,
} from "./types";

// /connectivity/status is not shown anywhere: checked against the live API on
// 2026-12-24, its `status` was "poor" for every vessel, including those with
// 100% signal quality, so it says nothing about the link.
export async function getVesselConnectivityStatus(
  vesselId: string
): Promise<SlashVesselConnectivityStatusResponse> {
  const raw = await starlinkFetch<SlashVesselConnectivityStatusResponse>(
    `/vessels/${encodeURIComponent(vesselId)}/connectivity/status`
  );
  return validateSlashResponse(
    slashVesselConnectivityStatusResponseSchema,
    raw,
    "GET vessel connectivity/status"
  );
}

const UPTIME_DAYS = 30;

export type UptimeSummary = { avgPct: number; days: number };

/** Mean of the daily uptime figures. Null when the API reported none. */
export function summarizeUptime(points: SlashConnectivityHistoryPoint[]): UptimeSummary | null {
  const values = points
    .map((p) => p.avgUptimePercent)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (values.length === 0) return null;
  return { avgPct: values.reduce((a, b) => a + b, 0) / values.length, days: values.length };
}

/** Uptime over the last 30 UTC days, for the vessel (all of its dishes together). */
export async function getVesselUptime(vesselId: string): Promise<UptimeSummary | null> {
  // Starting at a UTC midnight keeps the URL the same all day, so it can be cached.
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (UPTIME_DAYS - 1)));
  const raw = await starlinkFetch<SlashVesselConnectivityHistoryResponse>(
    `/vessels/${encodeURIComponent(vesselId)}/connectivity/history`,
    { query: { startDate: start.toISOString(), granularity: "day", limit: 100 }, revalidateSeconds: 900 }
  );
  const res = validateSlashResponse(slashVesselConnectivityHistoryResponseSchema, raw, "GET vessel connectivity/history");
  return summarizeUptime(res.historyPoints ?? []);
}

/** Average speeds per hour since `start` (a whole hour, so the URL can be cached). At most 100 hours. */
export async function getVesselHourlySpeeds(vesselId: string, start: Date): Promise<SlashConnectivityHistoryPoint[]> {
  const raw = await starlinkFetch<SlashVesselConnectivityHistoryResponse>(
    `/vessels/${encodeURIComponent(vesselId)}/connectivity/history`,
    { query: { startDate: start.toISOString(), granularity: "hour", limit: 100 }, revalidateSeconds: 300 }
  );
  const res = validateSlashResponse(slashVesselConnectivityHistoryResponseSchema, raw, "GET vessel connectivity/history");
  return res.historyPoints ?? [];
}

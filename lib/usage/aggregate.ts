// Pure helpers that turn UsageRecord rows into vessel, account and customer
// usage. No I/O, so billing, the portal, the admin pages and the tests share
// exactly the same arithmetic.

const GB = 1_000_000_000;

export type UsageRow = {
  customerAccount?: { toString(): string } | null;
  vesselId?: string | null;
  periodMonth: string;
  volumeDataBytes?: number | null;
  volumeMin?: number | null;
  volumeMsg?: number | null;
  volumeInBundleBytes?: number | null;
  volumeOutBundleBytes?: number | null;
  volumeTotalBytes?: number | null;
  consumptionMoney?: number | null;
  consumptionDataBytes?: number | null;
  consumptionMin?: number | null;
  consumptionMsg?: number | null;
  slashDataBytes?: number | null;
  dataOverridden?: boolean | null;
};

const SUMMED_FIELDS = [
  "volumeDataBytes",
  "volumeMin",
  "volumeMsg",
  "volumeInBundleBytes",
  "volumeOutBundleBytes",
  "volumeTotalBytes",
  "consumptionMoney",
  "consumptionDataBytes",
  "consumptionMin",
  "consumptionMsg",
] as const;

export type UsageTotals = Record<(typeof SUMMED_FIELDS)[number], number>;

export function toGB(bytes: number | null | undefined): number {
  return Math.round(((bytes ?? 0) / GB) * 100) / 100;
}

function emptyTotals(): UsageTotals {
  return Object.fromEntries(SUMMED_FIELDS.map((f) => [f, 0])) as UsageTotals;
}

/**
 * Data used on one row: an admin's figure wins, then CDR volume, then the
 * SLASH snapshot. Retail CDR imports create rows with no volume at all, which
 * is why a 0 that nobody typed falls through to SLASH.
 */
export function effectiveDataBytes(row: UsageRow): number {
  const recorded = row.volumeDataBytes ?? 0;
  if (row.dataOverridden || recorded > 0) return recorded;
  return row.slashDataBytes ?? 0;
}

/** Plain sum of rows. */
export function sumUsage(rows: UsageRow[]): UsageTotals {
  const totals = emptyTotals();
  for (const row of rows) {
    for (const field of SUMMED_FIELDS) {
      if (field === "volumeDataBytes") totals[field] += effectiveDataBytes(row);
      else if (field === "volumeTotalBytes") totals[field] += Math.max(row.volumeTotalBytes ?? 0, effectiveDataBytes(row));
      else totals[field] += row[field] ?? 0;
    }
  }
  return totals;
}

/**
 * Usage of one account for one month: the sum over its vessels.
 *
 * An account-level row (no vessel) measures the same traffic as the per-vessel
 * rows, seen from the CDR side, so adding it would count that traffic twice.
 * The larger of the two is used for each metric.
 */
export function aggregateAccountPeriod(rows: UsageRow[]): UsageTotals {
  const vessels = sumUsage(rows.filter((r) => r.vesselId));
  const account = sumUsage(rows.filter((r) => !r.vesselId));
  const totals = emptyTotals();
  for (const field of SUMMED_FIELDS) totals[field] = Math.max(vessels[field], account[field]);
  return totals;
}

/** Usage per month across any number of accounts (one account, or a whole customer). */
export function aggregateByPeriod(rows: UsageRow[]): Map<string, UsageTotals> {
  const groups = new Map<string, UsageRow[]>();
  for (const row of rows) {
    const key = `${row.periodMonth}|${row.customerAccount?.toString() ?? ""}`;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const byPeriod = new Map<string, UsageTotals>();
  for (const group of groups.values()) {
    const period = group[0].periodMonth;
    const accountTotals = aggregateAccountPeriod(group);
    const running = byPeriod.get(period) ?? emptyTotals();
    for (const field of SUMMED_FIELDS) running[field] += accountTotals[field];
    byPeriod.set(period, running);
  }
  return byPeriod;
}

/**
 * One vessel's usage from its account's rows for a single month, or null when
 * nothing is recorded. Account-level usage counts as the vessel's own only
 * when no other vessel could have produced it.
 */
export function resolveVesselUsage(
  accountPeriodRows: UsageRow[],
  vesselId: string,
  accountVesselIds: string[]
): UsageTotals | null {
  const onlyVessel =
    accountVesselIds.every((id) => id === vesselId) &&
    accountPeriodRows.every((r) => !r.vesselId || r.vesselId === vesselId);
  const rows = accountPeriodRows.filter((r) => (r.vesselId ? r.vesselId === vesselId : onlyVessel));
  return rows.length > 0 ? aggregateAccountPeriod(rows) : null;
}

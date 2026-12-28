// Data-usage alert rules. Pure functions (no database, no network) so they can
// be unit-tested; lib/usageAlerts/run.ts applies them to live account usage.

/** 100 is the "allowance used in full" notice; it also covers usage beyond the allowance. */
export const USAGE_ALERT_THRESHOLDS = [25, 50, 75, 100] as const;
export type UsageAlertThreshold = (typeof USAGE_ALERT_THRESHOLDS)[number];

export const USAGE_ALERT_STATUSES = ["PENDING", "SENT", "FAILED", "SKIPPED"] as const;
export type UsageAlertStatus = (typeof USAGE_ALERT_STATUSES)[number];

/** A FAILED send is retried on later runs until it has been attempted this many times. */
export const USAGE_ALERT_MAX_ATTEMPTS = 3;

export type RecordedUsageAlert = { status: UsageAlertStatus; attempts: number };

export type UsageAlertDecision =
  | { kind: "none" }
  /** Email `threshold`; record `supersede` (lower thresholds crossed in the same jump) as SKIPPED. */
  | { kind: "send"; threshold: UsageAlertThreshold; supersede: UsageAlertThreshold[] }
  /** Re-attempt a previously FAILED email for `threshold`. */
  | { kind: "retry"; threshold: UsageAlertThreshold };

/** Percentage of the allowance used, or null when there is no finite, positive allowance (unlimited / unknown). */
export function usagePercent(usedGB: number, allowanceGB: number | null): number | null {
  if (allowanceGB === null || !Number.isFinite(allowanceGB) || allowanceGB <= 0) return null;
  if (!Number.isFinite(usedGB) || usedGB < 0) return null;
  return (usedGB / allowanceGB) * 100;
}

/**
 * Which alert, if any, to send for this billing cycle.
 *
 * Only the highest threshold crossed is emailed. If usage jumps from 10% to
 * 60% between checks (e.g. a monthly CDR upload) the customer gets the 50%
 * notice, not 25% and 50% at once; the 25% one is recorded as skipped so it
 * never goes out late. Likewise a jump past 100% sends only the 100% notice,
 * since a 75% notice ("25% remaining") would no longer be true. Usage only
 * grows within a cycle, so a skipped lower threshold is never needed afterwards.
 */
export function decideUsageAlert(
  percent: number | null,
  recorded: ReadonlyMap<number, RecordedUsageAlert>
): UsageAlertDecision {
  if (percent === null) return { kind: "none" };

  const crossed = USAGE_ALERT_THRESHOLDS.filter((t) => percent >= t);
  if (crossed.length === 0) return { kind: "none" };

  const highest = crossed[crossed.length - 1];
  const existing = recorded.get(highest);
  if (!existing) {
    return { kind: "send", threshold: highest, supersede: crossed.slice(0, -1).filter((t) => !recorded.has(t)) };
  }
  if (existing.status === "FAILED" && existing.attempts < USAGE_ALERT_MAX_ATTEMPTS) {
    return { kind: "retry", threshold: highest };
  }
  return { kind: "none" };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Identifies a Starlink billing cycle for an account. An account with several
 * service lines on different cycles gets a key covering all of them, so the
 * thresholds reset whenever any of its lines starts a new cycle (its combined
 * usage drops then too). Falls back to the calendar month when SLASH reports
 * no cycle start.
 */
export function slashCycleKey(cycleStarts: readonly (string | null | undefined)[], fallbackPeriodMonth: string): string {
  const days = Array.from(new Set(cycleStarts.map((s) => (s ?? "").slice(0, 10)).filter((s) => DAY.test(s)))).sort();
  return `SLASH:${days.length > 0 ? days.join("+") : fallbackPeriodMonth}`;
}

/** CDR usage is kept per calendar month ("YYYYMM"). */
export function cdrCycleKey(periodMonth: string): string {
  return `CDR:${periodMonth}`;
}

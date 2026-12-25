import { startOfDateKey, toDateKey } from "@/lib/utils/timezone";

// "YYYYMM" period helpers. "Current" always means the current month in Sydney.

export function currentPeriodMonth(now = new Date()): string {
  return toDateKey(now).slice(0, 7).replace("-", "");
}

export function shiftPeriodMonth(periodMonth: string, months: number): string {
  const d = new Date(Date.UTC(Number(periodMonth.slice(0, 4)), Number(periodMonth.slice(4, 6)) - 1 + months, 1));
  return d.toISOString().slice(0, 7).replace("-", "");
}

export function previousPeriodMonth(now = new Date()): string {
  return shiftPeriodMonth(currentPeriodMonth(now), -1);
}

/** The period as an <input type="month"> value ("YYYY-MM"). */
export function periodInputValue(periodMonth: string): string {
  return `${periodMonth.slice(0, 4)}-${periodMonth.slice(4, 6)}`;
}

export function daysInPeriod(periodMonth: string): number {
  return new Date(Date.UTC(Number(periodMonth.slice(0, 4)), Number(periodMonth.slice(4, 6)), 0)).getUTCDate();
}

/** Day of the month in Sydney, 1-31. */
export function currentDayOfMonth(now = new Date()): number {
  return Number(toDateKey(now).slice(8, 10));
}

/** Days left after today in the current Sydney month; 0 on its last day. */
export function daysLeftInMonth(now = new Date()): number {
  return daysInPeriod(currentPeriodMonth(now)) - currentDayOfMonth(now);
}

/** The instant the month begins in Sydney. For filtering our own records. */
export function periodStart(periodMonth: string): Date {
  return startOfDateKey(`${periodInputValue(periodMonth)}-01`);
}

/** The calendar month in UTC. For the SLASH API only, whose dates are UTC. `end` is exclusive. */
export function periodBounds(periodMonth: string): { start: Date; end: Date } {
  const year = Number(periodMonth.slice(0, 4));
  const month = Number(periodMonth.slice(4, 6));
  return { start: new Date(Date.UTC(year, month - 1, 1)), end: new Date(Date.UTC(year, month, 1)) };
}

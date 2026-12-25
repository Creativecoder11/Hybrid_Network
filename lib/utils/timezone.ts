import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

// The whole app runs on Sydney time, whatever timezone the server or the
// user's browser is in. This zone switches between AEST (UTC+10) and AEDT
// (UTC+11) by itself. Safe to import from client components.
export const APP_TIMEZONE = "Australia/Sydney";

/** The Sydney calendar date of an instant, as "YYYY-MM-DD". */
export function toDateKey(date: Date = new Date()): string {
  return formatInTimeZone(date, APP_TIMEZONE, "yyyy-MM-dd");
}

/** Shifts a "YYYY-MM-DD" date by whole calendar days. */
export function addDaysToKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** Today's Sydney date, plus `offsetDays`, as an <input type="date"> value. */
export function dateInputValue(offsetDays = 0, now: Date = new Date()): string {
  return addDaysToKey(toDateKey(now), offsetDays);
}

/** The instant at which a "YYYY-MM-DD" date begins in Sydney. */
export function startOfDateKey(dateKey: string): Date {
  return fromZonedTime(`${dateKey}T00:00:00`, APP_TIMEZONE);
}

/** The instant at which the current Sydney day began. */
export function startOfToday(now: Date = new Date()): Date {
  return startOfDateKey(toDateKey(now));
}

/** Whole Sydney calendar days from today until `date`; negative once it has passed. */
export function calendarDaysUntil(date: Date, now: Date = new Date()): number {
  return Math.round((Date.parse(toDateKey(date)) - Date.parse(toDateKey(now))) / 86_400_000);
}

/** A bill stays payable through the whole of its due date, Sydney time. */
export function isPastDue(dueDate: Date, now: Date = new Date()): boolean {
  return dueDate.getTime() < startOfToday(now).getTime();
}

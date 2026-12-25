import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarDaysUntil, dateInputValue, isPastDue, startOfDateKey, startOfToday, toDateKey } from "@/lib/utils/timezone";
import {
  currentDayOfMonth,
  currentPeriodMonth,
  daysInPeriod,
  daysLeftInMonth,
  periodStart,
  previousPeriodMonth,
  shiftPeriodMonth,
} from "@/lib/usage/period";
import { formatDate, formatDateTime, formatPeriodMonth } from "@/lib/utils/format";

const at = (iso: string) => new Date(iso);

test("the month and day roll over at Sydney midnight", () => {
  // AEDT (UTC+11): midnight on 1 January is 13:00 UTC the day before.
  assert.equal(currentPeriodMonth(at("2026-12-31T12:59:59Z")), "202612");
  assert.equal(currentPeriodMonth(at("2026-12-31T13:00:00Z")), "202701");
  assert.equal(previousPeriodMonth(at("2026-12-31T13:00:00Z")), "202612");
  // AEST (UTC+10): midnight on 1 July is 14:00 UTC the day before.
  assert.equal(currentPeriodMonth(at("2026-06-30T13:59:59Z")), "202606");
  assert.equal(currentPeriodMonth(at("2026-06-30T14:00:00Z")), "202607");
  assert.equal(currentDayOfMonth(at("2026-06-30T14:00:00Z")), 1);
});

test("days begin at the right instant on both sides of daylight saving", () => {
  assert.equal(startOfDateKey("2026-07-01").toISOString(), "2026-06-30T14:00:00.000Z");
  assert.equal(periodStart("202701").toISOString(), "2026-12-31T13:00:00.000Z");
  // Clocks go forward on 4 October 2026: that day starts in AEST, the next in AEDT.
  assert.equal(startOfDateKey("2026-10-04").toISOString(), "2026-10-03T14:00:00.000Z");
  assert.equal(startOfDateKey("2026-10-05").toISOString(), "2026-10-04T13:00:00.000Z");
  assert.equal(startOfToday(at("2026-10-04T12:00:00Z")).toISOString(), "2026-10-03T14:00:00.000Z");
});

test("month arithmetic", () => {
  assert.equal(shiftPeriodMonth("202601", -1), "202512");
  assert.equal(shiftPeriodMonth("202612", 1), "202701");
  assert.equal(daysInPeriod("202802"), 29);
  assert.equal(daysLeftInMonth(at("2026-12-24T00:00:00Z")), 7);
  assert.equal(daysLeftInMonth(at("2026-12-31T00:00:00Z")), 0);
});

test("form dates default to the Sydney date", () => {
  const morning = at("2026-12-23T22:00:00Z"); // 9 am on the 24th in Sydney
  assert.equal(dateInputValue(0, morning), "2026-12-24");
  assert.equal(dateInputValue(14, morning), "2027-01-07");
});

test("a bill is overdue only once its due date has ended in Sydney", () => {
  const due = new Date("2026-12-24"); // how a date input is stored
  assert.equal(isPastDue(due, at("2026-12-24T12:59:59Z")), false);
  assert.equal(isPastDue(due, at("2026-12-24T13:00:00Z")), true);
  assert.equal(calendarDaysUntil(due, at("2026-12-23T22:00:00Z")), 0);
  assert.equal(calendarDaysUntil(due, at("2026-12-20T22:00:00Z")), 3);
  assert.equal(calendarDaysUntil(due, at("2026-12-24T13:00:00Z")), -1);
});

test("display formats use Sydney time", () => {
  assert.equal(formatDate("2026-12-23T22:00:00Z"), "24 Dec 2026");
  assert.match(formatDateTime("2026-06-30T14:05:00Z"), /01 Jul(y)? 2026.*00:05/);
  assert.equal(formatPeriodMonth("202612"), "December 2026");
  assert.equal(toDateKey(at("2026-12-23T22:00:00Z")), "2026-12-24");
});

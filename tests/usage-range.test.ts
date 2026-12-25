import { test } from "node:test";
import assert from "node:assert/strict";
import { hourlyRangeStart, parseUsageRange, sumHourlyUsage } from "@/lib/portal/usageRange";

const NOW = new Date("2026-12-25T04:30:00Z");
const point = (timestamp: string, down: number, up = 0, activeTerminals = 1) => ({
  timestamp,
  avgDownlinkMbps: down,
  avgUplinkMbps: up,
  activeTerminals,
});

test("the filter falls back to 1 month", () => {
  assert.equal(parseUsageRange("12h").value, "12h");
  assert.equal(parseUsageRange("week").value, "week");
  for (const bad of [undefined, "", "99h", ["12h", "24h"]]) assert.equal(parseUsageRange(bad).value, "month");
});

test("a range ends with the current hour", () => {
  assert.equal(hourlyRangeStart(12, NOW).toISOString(), "2026-12-24T17:00:00.000Z");
  const rows = sumHourlyUsage([[]], 24, NOW);
  assert.equal(rows.length, 24);
  assert.equal(rows[23].hour, "2026-12-25T04:00:00.000Z");
});

test("speeds become GB, added up across vessels and dishes", () => {
  const rows = sumHourlyUsage(
    [
      [point("2026-12-25T03:00:00Z", 6, 2), point("2026-12-25T04:00:00Z", 8)],
      [point("2026-12-25T03:00:00Z", 4, 0, 2), point("2026-12-24T10:00:00Z", 500)],
    ],
    12,
    NOW
  );
  assert.equal(rows[10].dataGB, 7.2, "8 Mbps for an hour is 3.6 GB, plus 2 dishes at 4 Mbps");
  assert.equal(rows[11].dataGB, 1.8, "only half of the current hour has passed");
  assert.equal(rows.reduce((s, r) => s + r.dataGB, 0), 9, "hours outside the range are ignored");
});

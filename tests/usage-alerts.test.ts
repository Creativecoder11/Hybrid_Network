import { test } from "node:test";
import assert from "node:assert/strict";
import {
  USAGE_ALERT_MAX_ATTEMPTS,
  cdrCycleKey,
  decideUsageAlert,
  slashCycleKey,
  usagePercent,
  type RecordedUsageAlert,
} from "@/lib/usageAlerts/thresholds";
import { usageAlertEmail } from "@/emails/templates";

// 25/50/75/100% data-usage notices: which one to send, and what it says.
// Pure functions, no database or SMTP.

const none = new Map<number, RecordedUsageAlert>();
const rec = (entries: [number, RecordedUsageAlert["status"], number?][]) =>
  new Map(entries.map(([t, status, attempts = 1]) => [t, { status, attempts }]));

test("usage percent needs a positive, finite allowance", () => {
  assert.equal(usagePercent(25, 100), 25);
  assert.equal(usagePercent(10, null), null);
  assert.equal(usagePercent(10, 0), null);
  assert.equal(usagePercent(10, Number.POSITIVE_INFINITY), null);
  assert.equal(usagePercent(Number.NaN, 100), null);
});

test("nothing is sent below 25% or without an allowance", () => {
  assert.deepEqual(decideUsageAlert(24.99, none), { kind: "none" });
  assert.deepEqual(decideUsageAlert(null, none), { kind: "none" });
});

test("each threshold is sent once as usage climbs", () => {
  assert.deepEqual(decideUsageAlert(25, none), { kind: "send", threshold: 25, supersede: [] });
  assert.deepEqual(decideUsageAlert(40, rec([[25, "SENT"]])), { kind: "none" });
  assert.deepEqual(decideUsageAlert(50.1, rec([[25, "SENT"]])), { kind: "send", threshold: 50, supersede: [] });
  assert.deepEqual(decideUsageAlert(80, rec([[25, "SENT"], [50, "SENT"]])), {
    kind: "send",
    threshold: 75,
    supersede: [],
  });
  assert.deepEqual(decideUsageAlert(90, rec([[25, "SENT"], [50, "SENT"], [75, "SENT"]])), { kind: "none" });
  assert.deepEqual(decideUsageAlert(100, rec([[25, "SENT"], [50, "SENT"], [75, "SENT"]])), {
    kind: "send",
    threshold: 100,
    supersede: [],
  });
});

test("a jump past several thresholds sends only the highest and supersedes the rest", () => {
  assert.deepEqual(decideUsageAlert(62, none), { kind: "send", threshold: 50, supersede: [25] });
  assert.deepEqual(decideUsageAlert(77, rec([[25, "SENT"]])), { kind: "send", threshold: 75, supersede: [50] });
});

test("usage past the allowance sends the 100% notice once, never a stale lower one", () => {
  // 75% would claim "25% remaining", which is untrue past the allowance.
  assert.deepEqual(decideUsageAlert(140, rec([[25, "SENT"]])), { kind: "send", threshold: 100, supersede: [50, 75] });
  assert.deepEqual(decideUsageAlert(99.99, none), { kind: "send", threshold: 75, supersede: [25, 50] });
  const all = rec([[25, "SENT"], [50, "SENT"], [75, "SENT"], [100, "SENT"]]);
  assert.deepEqual(decideUsageAlert(100, all), { kind: "none" });
  assert.deepEqual(decideUsageAlert(250, all), { kind: "none" });
});

test("a failed send is retried until the attempt limit, and an in-progress one is left alone", () => {
  assert.deepEqual(decideUsageAlert(55, rec([[50, "FAILED", 1]])), { kind: "retry", threshold: 50 });
  assert.deepEqual(decideUsageAlert(55, rec([[50, "FAILED", USAGE_ALERT_MAX_ATTEMPTS]])), { kind: "none" });
  assert.deepEqual(decideUsageAlert(55, rec([[50, "PENDING"]])), { kind: "none" });
  assert.deepEqual(decideUsageAlert(55, rec([[50, "SKIPPED"]])), { kind: "none" });
});

test("cycle keys reset per billing cycle", () => {
  assert.equal(slashCycleKey(["2026-12-03T00:00:00Z"], "202612"), "SLASH:2026-12-03");
  // Several lines: order-independent, de-duplicated.
  assert.equal(
    slashCycleKey(["2026-12-10T00:00:00Z", "2026-12-03", "2026-12-10"], "202612"),
    "SLASH:2026-12-03+2026-12-10"
  );
  assert.equal(slashCycleKey([null, "", undefined], "202612"), "SLASH:202612");
  assert.equal(cdrCycleKey("202612"), "CDR:202612");
});

test("the email carries the approved wording for each level", () => {
  for (const threshold of [25, 50, 75, 100] as const) {
    const { subject, html, text } = usageAlertEmail({ threshold, accountNumber: "HN-1001" });
    assert.match(subject, new RegExp(`${threshold}% of your monthly data allowance used \\(Account HN-1001\\)`));
    assert.ok(text.startsWith("Dear Customer,"));
    assert.ok(text.includes(`you have reached ${threshold}% of your monthly data allowance for the current billing period.`));
    assert.ok(text.includes(`• Monthly data allowance consumed: ${threshold}%`));
    assert.ok(text.includes(`• Remaining data allowance: ${100 - threshold}%`));
    assert.ok(text.includes("• Service status: Active"));
    assert.ok(text.includes("Phone: 1300 491 758"));
    assert.ok(text.includes("Website: www.hybridnetworks.net.au"));
    assert.ok(text.includes("Bridging the gap, Connecting the world."));
    assert.ok(text.endsWith("This is an automated service notification. Please do not reply directly to this email."));
    assert.ok(html.includes(`${threshold}% of your monthly data allowance</strong>`));
    assert.ok(html.includes("Please do not reply directly to this email."));
    // The layout's generic footer is replaced, not repeated.
    assert.ok(!html.includes("This is an automated message, please do not reply"));
  }
  assert.ok(usageAlertEmail({ threshold: 25, accountNumber: "A" }).text.includes("No action is required at this stage."));
  assert.ok(usageAlertEmail({ threshold: 50, accountNumber: "A" }).text.includes("No immediate action is required."));
  assert.ok(
    usageAlertEmail({ threshold: 75, accountNumber: "A" }).text.includes("as you are approaching your monthly data limit")
  );

  const full = usageAlertEmail({ threshold: 100, accountNumber: "A" });
  assert.ok(full.text.includes("• Remaining data allowance: 0%"));
  assert.ok(full.text.includes("has now been fully used"));
  // No empty "remaining" segment in the usage bar.
  assert.ok(!full.html.includes('width="0%"'));
});

test("the account number cannot break the subject line", () => {
  const { subject } = usageAlertEmail({ threshold: 25, accountNumber: "HN-1\r\nBcc: x@example.com" });
  assert.ok(!/[\r\n]/.test(subject));
});

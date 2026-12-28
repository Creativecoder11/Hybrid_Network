import "server-only";
import type { Types } from "mongoose";
import { connectDB } from "@/lib/db/connect";
import { UsageAlert } from "@/models/UsageAlert";
import { ActivityLog } from "@/models/ActivityLog";
import { sendMail, describeMailError } from "@/lib/email/mailer";
import { getAccountNotificationEmails } from "@/lib/accounts/recipients";
import { usageAlertEmail } from "@/emails/templates";
import { runThrottled } from "@/lib/utils/throttle";
import { loadAccountUsageSnapshots, type AccountUsageSnapshot } from "./accountUsage";
import {
  USAGE_ALERT_MAX_ATTEMPTS,
  USAGE_ALERT_THRESHOLDS,
  decideUsageAlert,
  usagePercent,
  type RecordedUsageAlert,
  type UsageAlertThreshold,
} from "./thresholds";

// Emails a customer when an account's data usage for the current billing
// cycle reaches 25%, 50%, 75% and 100% of its monthly allowance.
//
// Runs from a server timer (startUsageAlertTimer, every 30 minutes) and is
// caught up on admin dashboard loads, because Passenger hosts put idle apps
// to sleep. Safe to run from several processes at once — the admin and
// customer deployments share one database — because every notice is claimed
// by inserting its UsageAlert row first, and the unique
// (account, cycle, threshold) index lets only one process win.
//
// Set DISABLE_USAGE_ALERTS=true to turn the whole feature off.

export type UsageAlertRunResult = { checked: number; sent: number; failed: number };

type Candidate = { snapshot: AccountUsageSnapshot; percent: number };

export function usageAlertsDisabled(): boolean {
  return process.env.DISABLE_USAGE_ALERTS === "true";
}

let inFlight: Promise<UsageAlertRunResult> | null = null;

/** One run per process at a time; concurrent callers share it. */
export function runUsageAlerts(): Promise<UsageAlertRunResult> {
  if (!inFlight) {
    inFlight = runOnce().finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

async function runOnce(): Promise<UsageAlertRunResult> {
  await connectDB();
  // The unique index must exist before claiming, or two processes could both
  // "win" on a fresh database. init() is cached after the first call.
  await UsageAlert.init();

  const snapshots = await loadAccountUsageSnapshots();
  const candidates: Candidate[] = snapshots.flatMap((snapshot) => {
    const percent = usagePercent(snapshot.usedGB, snapshot.allowanceGB);
    return percent !== null && percent >= USAGE_ALERT_THRESHOLDS[0] ? [{ snapshot, percent }] : [];
  });
  const result: UsageAlertRunResult = { checked: snapshots.length, sent: 0, failed: 0 };
  if (candidates.length === 0) return result;

  const recordedByCycle = await loadRecorded(candidates);

  for (const candidate of candidates) {
    const { snapshot, percent } = candidate;
    try {
      const recorded = recordedByCycle.get(cycleId(snapshot.accountId, snapshot.cycleKey)) ?? new Map();
      const decision = decideUsageAlert(percent, recorded);
      if (decision.kind === "none") continue;

      const claim =
        decision.kind === "send"
          ? await claimNew(candidate, decision.threshold, decision.supersede)
          : await claimRetry(candidate, decision.threshold, recorded.get(decision.threshold)!.attempts);
      if (!claim) continue; // another process got there first

      if (await deliver(candidate, decision.threshold, claim)) result.sent++;
      else result.failed++;
    } catch (err) {
      console.error(`[usage-alerts] account ${snapshot.accountNumber} failed:`, err);
    }
  }
  return result;
}

const cycleId = (accountId: string, cycleKey: string) => `${accountId}|${cycleKey}`;

async function loadRecorded(candidates: Candidate[]): Promise<Map<string, Map<number, RecordedUsageAlert>>> {
  const rows = await UsageAlert.find({
    customerAccount: { $in: candidates.map((c) => c.snapshot.accountId) },
    cycleKey: { $in: Array.from(new Set(candidates.map((c) => c.snapshot.cycleKey))) },
  })
    .select("customerAccount cycleKey threshold status attempts")
    .lean();

  const byCycle = new Map<string, Map<number, RecordedUsageAlert>>();
  for (const r of rows) {
    const id = cycleId(r.customerAccount.toString(), r.cycleKey);
    const m = byCycle.get(id) ?? new Map<number, RecordedUsageAlert>();
    m.set(r.threshold, { status: r.status ?? "PENDING", attempts: r.attempts ?? 0 });
    byCycle.set(id, m);
  }
  return byCycle;
}

type Claim = { id: Types.ObjectId; attempts: number };

function usageFields({ snapshot, percent }: Candidate) {
  return {
    customer: snapshot.customerId,
    customerAccount: snapshot.accountId,
    accountNumber: snapshot.accountNumber,
    cycleKey: snapshot.cycleKey,
    source: snapshot.source,
    usedGB: snapshot.usedGB,
    allowanceGB: snapshot.allowanceGB,
    percent: Math.round(percent * 10) / 10,
    recipient: snapshot.recipient,
  };
}

async function claimNew(
  candidate: Candidate,
  threshold: UsageAlertThreshold,
  supersede: UsageAlertThreshold[]
): Promise<Claim | null> {
  const fields = usageFields(candidate);
  let id: Types.ObjectId;
  try {
    const doc = await UsageAlert.create({ ...fields, threshold, status: "PENDING", attempts: 1 });
    id = doc._id;
  } catch (err) {
    if (isDuplicateKeyError(err)) return null;
    throw err;
  }
  if (supersede.length > 0) {
    await UsageAlert.insertMany(
      supersede.map((t) => ({ ...fields, threshold: t, status: "SKIPPED" as const })),
      { ordered: false }
    ).catch((err: unknown) => {
      if (!isDuplicateKeyError(err)) throw err;
    });
  }
  return { id, attempts: 1 };
}

async function claimRetry(candidate: Candidate, threshold: UsageAlertThreshold, attempts: number): Promise<Claim | null> {
  const { customerAccount, cycleKey, ...latest } = usageFields(candidate);
  const doc = await UsageAlert.findOneAndUpdate(
    { customerAccount, cycleKey, threshold, status: "FAILED", attempts },
    { $set: { ...latest, status: "PENDING" }, $inc: { attempts: 1 } },
    { returnDocument: "after" }
  )
    .select("_id attempts")
    .lean();
  return doc ? { id: doc._id, attempts: doc.attempts ?? attempts + 1 } : null;
}

async function deliver(candidate: Candidate, threshold: UsageAlertThreshold, claim: Claim): Promise<boolean> {
  const { snapshot } = candidate;
  const fields = usageFields(candidate);
  const logBase = {
    actor: null,
    targetCustomer: snapshot.customerId,
    targetAccount: snapshot.accountId,
  };
  const meta = {
    threshold,
    accountNumber: snapshot.accountNumber,
    percent: fields.percent,
    usedGB: snapshot.usedGB,
    allowanceGB: snapshot.allowanceGB,
    source: snapshot.source,
    cycleKey: snapshot.cycleKey,
  };

  const { subject, html, text } = usageAlertEmail({ threshold, accountNumber: snapshot.accountNumber });
  const recipients = await getAccountNotificationEmails(snapshot.customerId, snapshot.accountId);
  const to = recipients.length > 0 ? recipients : [snapshot.recipient];
  try {
    const mail = await sendMail({ to, subject, html, text });
    await UsageAlert.updateOne(
      { _id: claim.id },
      { $set: { status: "SENT", recipient: to.join(", "), delivered: mail.delivered, sentAt: new Date(), lastError: "" } }
    );
    await ActivityLog.create({ ...logBase, action: "USAGE_ALERT_SENT", meta: { ...meta, recipients: to, delivered: mail.delivered } });
    return true;
  } catch (err) {
    // Full error server-side only; the stored message is credential-free.
    console.error(`[usage-alerts] failed to email ${threshold}% notice for account ${snapshot.accountNumber}:`, err);
    const error = describeMailError(err);
    await UsageAlert.updateOne({ _id: claim.id }, { $set: { status: "FAILED", lastError: error } });
    await ActivityLog.create({
      ...logBase,
      action: "USAGE_ALERT_FAILED",
      meta: { ...meta, error, attempt: claim.attempts, willRetry: claim.attempts < USAGE_ALERT_MAX_ATTEMPTS },
    });
    return false;
  }
}

function isDuplicateKeyError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: number; writeErrors?: { code?: number; err?: { code?: number } }[] };
  if (e.code === 11000) return true;
  return Array.isArray(e.writeErrors) && e.writeErrors.length > 0 && e.writeErrors.every((w) => (w.code ?? w.err?.code) === 11000);
}

// Page loads only catch up on runs the timer missed while the app was asleep.
const CATCH_UP_INTERVAL_MS = 15 * 60 * 1000;

/** Throttled, never throws — for page loads (via after()) and the timer. */
export async function runUsageAlertsSafely(): Promise<void> {
  if (usageAlertsDisabled()) return;
  try {
    await runThrottled("usage-alerts", CATCH_UP_INTERVAL_MS, async () => {
      const { checked, sent, failed } = await runUsageAlerts();
      if (sent > 0 || failed > 0) {
        console.log(`[usage-alerts] checked ${checked} account(s): ${sent} notice(s) sent, ${failed} failed`);
      }
    });
  } catch (err) {
    console.error("[usage-alerts] run failed:", err);
  }
}

declare global {
  var _usageAlertTimer: ReturnType<typeof setInterval> | undefined;
}

const TIMER_FIRST_RUN_MS = 90 * 1000;
const TIMER_INTERVAL_MS = 30 * 60 * 1000;

/** Checks usage shortly after boot and then every 30 minutes. */
export function startUsageAlertTimer(): void {
  if (usageAlertsDisabled()) return;
  if (globalThis._usageAlertTimer) return;
  setTimeout(() => void runUsageAlertsSafely(), TIMER_FIRST_RUN_MS).unref();
  globalThis._usageAlertTimer = setInterval(() => void runUsageAlertsSafely(), TIMER_INTERVAL_MS);
  globalThis._usageAlertTimer.unref();
}

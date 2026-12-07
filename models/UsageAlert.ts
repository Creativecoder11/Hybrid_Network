import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";
import { USAGE_ALERT_STATUSES, USAGE_ALERT_THRESHOLDS } from "@/lib/usageAlerts/thresholds";

export const USAGE_ALERT_SOURCES = ["SLASH", "CDR"] as const;
export type UsageAlertSource = (typeof USAGE_ALERT_SOURCES)[number];

// One row per Customer Account, billing cycle and threshold (25/50/75/100%).
// The unique index is what guarantees a customer gets each notice at most
// once per cycle, even with the admin and customer apps both running the
// check against the same database (see lib/usageAlerts/run.ts):
//   PENDING -> SENT        claimed, then emailed
//   PENDING -> FAILED      email failed; retried on later runs (max attempts)
//   SKIPPED                superseded by a higher threshold crossed in the same jump
const UsageAlertSchema = new Schema(
  {
    customer: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    customerAccount: { type: Schema.Types.ObjectId, ref: "CustomerAccount", required: true },
    accountNumber: { type: String, default: "" },
    // "SLASH:<cycle start day(s)>" or "CDR:<YYYYMM>" — see thresholds.ts.
    cycleKey: { type: String, required: true },
    threshold: { type: Number, enum: USAGE_ALERT_THRESHOLDS, required: true },
    status: { type: String, enum: USAGE_ALERT_STATUSES, default: "PENDING" },

    // Usage at the time of the check, for support follow-up.
    source: { type: String, enum: USAGE_ALERT_SOURCES, required: true },
    usedGB: { type: Number, default: 0 },
    allowanceGB: { type: Number, default: null },
    percent: { type: Number, default: 0 },

    recipient: { type: String, default: "" },
    // false when SMTP is not configured (dev mode: the mailer only logs).
    delivered: { type: Boolean, default: false },
    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: "" },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true }
);

UsageAlertSchema.index(
  { customerAccount: 1, cycleKey: 1, threshold: 1 },
  { unique: true, name: "account_cycle_threshold_unique" }
);

export type UsageAlertDoc = InferSchemaType<typeof UsageAlertSchema>;

export const UsageAlert: Model<UsageAlertDoc> =
  (mongoose.models.UsageAlert as Model<UsageAlertDoc>) ||
  mongoose.model<UsageAlertDoc>("UsageAlert", UsageAlertSchema);

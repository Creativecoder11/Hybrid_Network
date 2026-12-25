import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

export const USAGE_SOURCES = ["CDR", "MANUAL", "CDR+MANUAL", "SLASH"] as const;
export type UsageSource = (typeof USAGE_SOURCES)[number];

const UsageRecordSchema = new Schema(
  {
    customer: { type: Schema.Types.ObjectId, ref: "User", required: true },
    // Usage is kept per Customer Account. null only on rows created before
    // accounts existed and not yet migrated (see lib/migrations/).
    customerAccount: { type: Schema.Types.ObjectId, ref: "CustomerAccount", default: null },
    // SLASH vessel id. "" = account-level usage that can't be tied to one
    // vessel (CDR rows carry no vessel id, so an account with several vessels
    // keeps its CDR usage here). See lib/usage/aggregate.ts for how the two
    // are combined.
    vesselId: { type: String, default: "", index: true },
    subscription: { type: Schema.Types.ObjectId, ref: "Subscription", default: null },
    periodMonth: { type: String, required: true }, // "YYYYMM"

    volumeDataBytes: { type: Number, default: 0 },
    volumeMin: { type: Number, default: 0 },
    volumeMsg: { type: Number, default: 0 },
    volumeInBundleBytes: { type: Number, default: 0 },
    volumeOutBundleBytes: { type: Number, default: 0 },
    volumeTotalBytes: { type: Number, default: 0 },

    // Billable data (priority + standard) for the month as last read from
    // SLASH. Kept apart from volumeDataBytes so CDR uploads and live syncs
    // never overwrite each other.
    slashDataBytes: { type: Number, default: null },
    slashSyncedAt: { type: Date, default: null },
    // True once an admin has typed a data figure, including an explicit 0.
    dataOverridden: { type: Boolean, default: false },

    consumptionMoney: { type: Number, default: 0 },
    consumptionDataBytes: { type: Number, default: 0 },
    consumptionMin: { type: Number, default: 0 },
    consumptionMsg: { type: Number, default: 0 },

    currency: { type: String, default: "USD" },
    cdrPriceTotal: { type: Number, default: 0 },
    cdrPriceInvoiced: { type: Number, default: 0 },

    source: { type: String, enum: USAGE_SOURCES, default: "CDR" },
    cdrBatch: { type: Schema.Types.ObjectId, ref: "CdrBatch", default: null },

    lastUpdatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

// One row per vessel per month (plus at most one account-level row). The
// earlier { customer, customerAccount, periodMonth } unique index is dropped by
// the 003 migration — it would allow only one vessel per account.
UsageRecordSchema.index(
  { customer: 1, customerAccount: 1, vesselId: 1, periodMonth: 1 },
  { unique: true, name: "customer_account_vessel_period_unique" }
);
UsageRecordSchema.index({ customerAccount: 1, periodMonth: 1 });

export type UsageRecordDoc = InferSchemaType<typeof UsageRecordSchema>;

export const UsageRecord: Model<UsageRecordDoc> =
  (mongoose.models.UsageRecord as Model<UsageRecordDoc>) ||
  mongoose.model<UsageRecordDoc>("UsageRecord", UsageRecordSchema);

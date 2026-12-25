import mongoose, { Schema, type InferSchemaType, type Model } from "mongoose";

export const SUBSCRIPTION_STATUSES = ["ACTIVE", "PAUSED", "CANCELLED"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

// One Service Plan on one vessel. customer / customerAccount are ownership
// references so account- and customer-wide queries stay fast.
const SubscriptionSchema = new Schema(
  {
    customer: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    customerAccount: { type: Schema.Types.ObjectId, ref: "CustomerAccount", default: null, index: true },
    // SLASH vessel id. Required on every new subscription; it can only be
    // missing on account-level rows that predate per-vessel plans and whose
    // account had no vessel to move them to (see lib/migrations/003).
    vesselId: { type: String, required: true, trim: true },
    // Name at the time of assignment, so lists don't depend on SLASH.
    vesselName: { type: String, default: "", trim: true },
    plan: { type: Schema.Types.ObjectId, ref: "ServicePlan", required: true },
    startDate: { type: Date, required: true, default: Date.now },
    endDate: { type: Date, default: null },
    status: { type: String, enum: SUBSCRIPTION_STATUSES, default: "ACTIVE" },
    staticIp: { type: String, default: "" },
    terminalIds: { type: [String], default: [] },
  },
  { timestamps: true }
);

SubscriptionSchema.index({ customer: 1, status: 1 });
SubscriptionSchema.index({ vesselId: 1, status: 1 });
// A vessel has at most one ACTIVE plan. `$gt: ""` leaves out legacy rows
// without a vessel, which would otherwise all collide on null.
SubscriptionSchema.index(
  { vesselId: 1 },
  {
    unique: true,
    name: "one_active_plan_per_vessel",
    partialFilterExpression: { status: "ACTIVE", vesselId: { $gt: "" } },
  }
);

export type SubscriptionDoc = InferSchemaType<typeof SubscriptionSchema>;

export const Subscription: Model<SubscriptionDoc> =
  (mongoose.models.Subscription as Model<SubscriptionDoc>) ||
  mongoose.model<SubscriptionDoc>("Subscription", SubscriptionSchema);

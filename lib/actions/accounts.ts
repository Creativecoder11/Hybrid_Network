"use server";

import { revalidatePath } from "next/cache";
import mongoose from "mongoose";
import { connectDB } from "@/lib/db/connect";
import { User, CUSTOMER_PROFILE_FILTER } from "@/models/User";
import { CustomerAccount, normalizeAccountNumber } from "@/models/CustomerAccount";
import { Subscription } from "@/models/Subscription";
import { ServicePlan } from "@/models/ServicePlan";
import { Invoice } from "@/models/Invoice";
import { UsageRecord } from "@/models/UsageRecord";
import { CdrRecord } from "@/models/CdrRecord";
import { CdrChargeRecord } from "@/models/CdrChargeRecord";
import { ActivityLog } from "@/models/ActivityLog";
import { getAuthorizedUser } from "@/lib/auth/dal";
import { lookupVesselName, validateVesselIds } from "@/lib/accounts/vessels";
import { endPlansForUnlinkedVessels, setVesselPlan } from "@/lib/accounts/vesselPlans";
import { syncAccountUsage } from "@/lib/usage/sync";
import { currentPeriodMonth, previousPeriodMonth } from "@/lib/usage/period";
import { customerAccountSchema, parseList, vesselPlanSchema } from "@/lib/validations/account";
import type { ActionState } from "@/lib/actions/customers";

// Admin management of Customer Accounts (the account number = the Customer
// Code on CDR rows). Each account belongs to exactly one Customer Profile.

function str(formData: FormData, key: string): string {
  return String(formData.get(key) ?? "").trim();
}

function readForm(formData: FormData) {
  // One vesselId / vesselPlanId / vesselStaticIp triple per vessel row.
  const planIds = formData.getAll("vesselPlanId");
  const staticIps = formData.getAll("vesselStaticIp");
  const vessels = formData.getAll("vesselId").map((id, i) => ({
    vesselId: String(id).trim(),
    planId: String(planIds[i] ?? "").trim() || null,
    staticIp: String(staticIps[i] ?? "").trim(),
  }));
  return {
    id: str(formData, "id") || undefined,
    customerId: str(formData, "customerId"),
    accountNumber: str(formData, "accountNumber"),
    name: str(formData, "name"),
    status: (str(formData, "status") || "ACTIVE") as "ACTIVE" | "SUSPENDED" | "CLOSED",
    vessels,
    slashAccountNumber: str(formData, "slashAccountNumber"),
    iccids: parseList(str(formData, "iccids")),
    cardName: str(formData, "cardName"),
    allowedProductCodes: parseList(str(formData, "allowedProductCodes")),
    alertEmails: parseList(str(formData, "alertEmails")),
    notes: str(formData, "notes"),
  };
}

/** Returns an error when any of the chosen plans no longer exists. */
async function validatePlanIds(planIds: (string | null)[]): Promise<string | null> {
  const unique = Array.from(new Set(planIds.filter((id): id is string => Boolean(id))));
  if (unique.length === 0) return null;
  const found = await ServicePlan.countDocuments({ _id: { $in: unique } });
  return found === unique.length ? null : "A selected Service Plan no longer exists. Reload the page and choose again.";
}

/** Assigns, changes or removes (empty planId) the Service Plan of one vessel. */
export async function assignVesselPlanAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  const parsed = vesselPlanSchema.safeParse({
    accountId: str(formData, "accountId"),
    vesselId: str(formData, "vesselId"),
    planId: str(formData, "planId") || null,
    staticIp: str(formData, "staticIp"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Please check the form and try again." };
  const { accountId, vesselId, planId, staticIp } = parsed.data;

  await connectDB();
  const account = await CustomerAccount.findOne({ _id: accountId, starlinkVesselIds: vesselId }).select("customer").lean();
  if (!account) return { error: "This vessel is no longer linked to the account." };
  const planError = await validatePlanIds([planId]);
  if (planError) return { error: planError };

  const customerId = account.customer.toString();
  try {
    await setVesselPlan({
      customerId,
      accountId,
      vesselId,
      vesselName: await lookupVesselName(vesselId),
      planId,
      staticIp,
      actorId: admin.id,
    });
  } catch (err) {
    console.error(`[accounts] plan change for vessel ${vesselId} failed:`, err);
    return { error: "The plan could not be saved. Reload the page and try again." };
  }

  revalidatePath(`/admin/customers/${customerId}`);
  revalidatePath("/admin/customers");
  revalidatePath("/admin/billing");
  revalidatePath("/portal", "layout");
  return { success: planId ? "Vessel plan saved." : "Plan removed from the vessel." };
}

/** Reads this and last month's usage from SLASH for every vessel of the customer. */
export async function syncCustomerUsageAction(customerId: string): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };
  if (!mongoose.isValidObjectId(customerId)) return { error: "Customer not found." };

  await connectDB();
  const accounts = await CustomerAccount.find({ customer: customerId, "starlinkVesselIds.0": { $exists: true } })
    .select("starlinkVesselIds")
    .lean();
  if (accounts.length === 0) return { error: "This customer has no Starlink vessels linked." };

  const results = [];
  for (const account of accounts) {
    for (const periodMonth of [currentPeriodMonth(), previousPeriodMonth()]) {
      results.push(
        ...(await syncAccountUsage({
          customerId,
          accountId: account._id.toString(),
          accountVesselIds: account.starlinkVesselIds.filter(Boolean),
          periodMonth,
          maxAgeMs: 0,
        }))
      );
    }
  }
  revalidatePath(`/admin/customers/${customerId}`);
  const failed = results.filter((r) => r.status === "error");
  if (failed.length > 0) {
    const vessels = Array.from(new Set(failed.map((r) => r.vesselId)));
    return { error: `Usage could not be read for ${vessels.join(", ")}: ${failed[0].error}` };
  }
  return { success: "Vessel usage updated from Starlink." };
}

export async function saveCustomerAccountAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) return { error: "You're not authorized to perform this action." };

  const parsed = customerAccountSchema.safeParse(readForm(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Please check the form and try again." };
  const data = parsed.data;

  await connectDB();
  const profile = await User.findOne({ _id: data.customerId, ...CUSTOMER_PROFILE_FILTER }).select("_id").lean();
  if (!profile) return { error: "Customer not found." };

  const normalized = normalizeAccountNumber(data.accountNumber);
  const numberTaken = await CustomerAccount.findOne({
    accountNumberNormalized: normalized,
    ...(data.id ? { _id: { $ne: data.id } } : {}),
  })
    .select("customer")
    .lean();
  if (numberTaken) return { error: `Account number ${data.accountNumber} is already in use.` };

  const vesselIds = data.vessels.map((v) => v.vesselId);
  const vesselError = await validateVesselIds(vesselIds, data.id);
  if (vesselError) return { error: vesselError };
  const planError = await validatePlanIds(data.vessels.map((v) => v.planId));
  if (planError) return { error: planError };

  const fields = {
    accountNumber: data.accountNumber,
    name: data.name,
    status: data.status,
    starlinkVesselIds: vesselIds,
    slashAccountNumber: data.slashAccountNumber,
    iccids: data.iccids,
    cardName: data.cardName,
    allowedProductCodes: data.allowedProductCodes,
    alertEmails: data.alertEmails,
    notes: data.notes,
  };

  let account;
  if (data.id) {
    account = await CustomerAccount.findOne({ _id: data.id, customer: data.customerId });
    if (!account) return { error: "Customer Account not found." };
    const before = { accountNumber: account.accountNumber, status: account.status, vessels: [...account.starlinkVesselIds] };
    account.set(fields);
    await account.save();
    await ActivityLog.create({
      actor: admin.id,
      targetCustomer: data.customerId,
      targetAccount: account._id,
      action: "CUSTOMER_ACCOUNT_UPDATED",
      meta: { before, after: { accountNumber: account.accountNumber, status: account.status, vessels: account.starlinkVesselIds } },
    });
  } else {
    account = await CustomerAccount.create({ ...fields, customer: data.customerId, createdBy: admin.id });
    await ActivityLog.create({
      actor: admin.id,
      targetCustomer: data.customerId,
      targetAccount: account._id,
      action: "CUSTOMER_ACCOUNT_CREATED",
      meta: { accountNumber: account.accountNumber, vessels: account.starlinkVesselIds },
    });
  }

  const owner = { customerId: data.customerId, accountId: account._id.toString(), actorId: admin.id };
  try {
    await endPlansForUnlinkedVessels({ ...owner, linkedVesselIds: vesselIds });
    for (const v of data.vessels) {
      await setVesselPlan({ ...owner, ...v, vesselName: v.planId ? await lookupVesselName(v.vesselId) : "" });
    }
  } catch (err) {
    console.error(`[accounts] vessel plans for account ${account.accountNumber} failed:`, err);
    return { error: "The account was saved, but not every vessel plan was. Close this form, reload the page and check the plans." };
  }

  revalidatePath(`/admin/customers/${data.customerId}`);
  revalidatePath("/admin/customers");
  revalidatePath("/admin/billing");
  revalidatePath("/portal", "layout");
  return { success: data.id ? "Customer Account updated." : `Customer Account ${account.accountNumber} created.` };
}

/**
 * Deletes an account only when nothing references it. Accounts with bills,
 * usage or CDR history must be CLOSED instead, so tax invoices and audit
 * trails keep pointing at a real account.
 */
export async function deleteCustomerAccountAction(accountId: string): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN"]);
  if (!admin) return { error: "Only a Super Admin can delete Customer Accounts." };
  if (!mongoose.isValidObjectId(accountId)) return { error: "Customer Account not found." };

  await connectDB();
  const account = await CustomerAccount.findById(accountId);
  if (!account) return { error: "Customer Account not found." };

  const [invoices, usage, cdr, charges] = await Promise.all([
    // Raw collection count: includes invoices in the Trash, which the model's
    // soft-delete hook would otherwise hide.
    Invoice.collection.countDocuments({ customerAccount: account._id }),
    // Automatic SLASH snapshots alone aren't history worth keeping an account for.
    UsageRecord.countDocuments({ customerAccount: account._id, source: { $ne: "SLASH" } }),
    CdrRecord.countDocuments({ customerAccount: account._id }),
    CdrChargeRecord.countDocuments({ customerAccount: account._id }),
  ]);
  if (invoices + usage + cdr + charges > 0) {
    return { error: "This account has billing, usage or CDR history. Set its status to Closed instead of deleting it." };
  }

  await Promise.all([
    Invoice.deleteMany({ customerAccount: account._id }),
    Subscription.deleteMany({ customerAccount: account._id }),
    UsageRecord.deleteMany({ customerAccount: account._id }),
    User.updateMany({ accountAccess: account._id }, { $pull: { accountAccess: account._id } }),
    CdrRecord.updateMany(
      { customerAccount: account._id },
      { $set: { customerAccount: null, allocationStatus: "UNALLOCATED", unallocatedReasonCode: "CUSTOMER_NOT_FOUND" } }
    ),
    CdrChargeRecord.updateMany(
      { customerAccount: account._id },
      { $set: { customerAccount: null, status: "UNMATCHED", unallocatedReasonCode: "CUSTOMER_CODE_NOT_FOUND" } }
    ),
    CustomerAccount.deleteOne({ _id: account._id }),
  ]);
  await ActivityLog.create({
    actor: admin.id,
    targetCustomer: account.customer,
    action: "CUSTOMER_ACCOUNT_DELETED",
    meta: { accountNumber: account.accountNumber },
  });

  revalidatePath(`/admin/customers/${account.customer.toString()}`);
  revalidatePath("/admin/customers");
  revalidatePath("/admin/billing");
  return { success: `Customer Account ${account.accountNumber} deleted.` };
}

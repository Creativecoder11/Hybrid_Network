import "server-only";
import type { Types } from "mongoose";
import { connectDB } from "@/lib/db/connect";
import { User } from "@/models/User";
import { CustomerAccount } from "@/models/CustomerAccount";

export type RecipientCandidate = {
  email: string;
  status?: string | null;
  accountAccessAll?: boolean | null;
  accountAccess?: string[];
};

/**
 * Pure recipient resolver for one Customer Account: includes the primary login
 * and every non-suspended portal user with access to that account, plus any
 * extra `alertEmails` configured directly on the account. Deduplicated and
 * lowercased, preserving primary-first order.
 */
export function collectAccountEmails(params: {
  accountId?: string | null;
  users: RecipientCandidate[];
  alertEmails?: string[] | null;
}): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const accountId = params.accountId ? String(params.accountId) : null;

  const push = (raw: string | null | undefined) => {
    const email = String(raw ?? "").trim().toLowerCase();
    if (!email || !email.includes("@") || seen.has(email)) return;
    seen.add(email);
    result.push(email);
  };

  for (const u of params.users) {
    if (u.status === "SUSPENDED") continue;
    const hasAccess =
      !accountId ||
      u.accountAccessAll !== false ||
      (u.accountAccess ?? []).map(String).includes(accountId);
    if (hasAccess) push(u.email);
  }

  for (const email of params.alertEmails ?? []) {
    push(email);
  }

  return result;
}

/**
 * Resolves every email address that should receive alerts, invoices, and
 * payment reminders for the given customer + account.
 */
export async function getAccountNotificationEmails(
  customerId: string | Types.ObjectId,
  accountId?: string | Types.ObjectId | null
): Promise<string[]> {
  await connectDB();
  const [users, account] = await Promise.all([
    User.find({
      role: "CUSTOMER",
      $or: [{ _id: customerId }, { customerProfile: customerId }],
    })
      .select("email status customerProfile accountAccessAll accountAccess")
      .sort({ customerProfile: 1, createdAt: 1 })
      .lean(),
    accountId ? CustomerAccount.findById(accountId).select("alertEmails").lean() : null,
  ]);

  return collectAccountEmails({
    accountId: accountId ? accountId.toString() : null,
    users: users.map((u) => ({
      email: u.email,
      status: u.status,
      accountAccessAll: u.accountAccessAll,
      accountAccess: (u.accountAccess ?? []).map((id) => id.toString()),
    })),
    alertEmails: account?.alertEmails ?? [],
  });
}

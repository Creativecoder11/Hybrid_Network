"use server";

import { redirect } from "next/navigation";
import { getAuthorizedUser } from "@/lib/auth/dal";
import { endPreview, resolvePreviewTarget, startPreview } from "@/lib/auth/impersonation";
import type { ActionState } from "@/lib/actions/customers";

/**
 * Opens the customer portal as one of this customer's logins, read-only.
 * Only SUPER_ADMIN / SUB_ADMIN may start it, and only for customer logins
 * (the profile's own login by default, or one of its portal users).
 * On success the browser is redirected; on failure an error comes back.
 */
export async function startPortalPreviewAction(
  customerProfileId: string,
  portalUserId?: string | null
): Promise<ActionState> {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  // A preview session has role CUSTOMER, so it can never start another preview.
  if (!admin || admin.impersonation) return { error: "Only an admin can preview the customer portal." };

  const target = await resolvePreviewTarget(customerProfileId, portalUserId ?? null);
  if ("error" in target) return { error: target.error };

  let destination: string;
  try {
    destination = await startPreview(admin.id, target);
  } catch (err) {
    console.error("[preview] could not start portal preview:", err);
    return { error: "Could not start the preview. Sign in again and retry." };
  }
  redirect(destination);
}

/** "Exit Preview": ends the preview and returns the admin to where they started it. */
export async function exitPortalPreviewAction(): Promise<void> {
  redirect(await endPreview());
}

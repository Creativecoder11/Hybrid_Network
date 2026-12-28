import { NextResponse } from "next/server";
import { connectDB } from "@/lib/db/connect";
import { CustomerAccount } from "@/models/CustomerAccount";
import { User } from "@/models/User";
import { getAuthorizedUser } from "@/lib/auth/dal";
import { listVessels } from "@/lib/starlink/vessels";
import {
  describeStarlinkError,
  friendlyStarlinkErrorMessage,
  hasSlashApiKey,
} from "@/lib/starlink/client";
import type { VesselOption } from "@/lib/types/admin";

/**
 * Returns every Starlink/SLASH vessel in the tenant together with its current
 * Customer Account assignment (if any), for searchable vessel pickers in admin
 * forms.
 */
export async function GET() {
  const admin = await getAuthorizedUser(["SUPER_ADMIN", "SUB_ADMIN"]);
  if (!admin) {
    return NextResponse.json({ error: "Not authorized.", vessels: [] }, { status: 403 });
  }

  if (!hasSlashApiKey()) {
    return NextResponse.json(
      { vessels: [], error: "Starlink / SLASH API key is not configured." },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  }

  await connectDB();

  const [slashResult, linkedAccounts] = await Promise.all([
    listVessels()
      .then((vessels) => ({ vessels, error: null as string | null }))
      .catch((err) => {
        console.error(`[api/admin/vessels] GET /vessels failed: ${describeStarlinkError(err)}`);
        return { vessels: null, error: friendlyStarlinkErrorMessage(err) };
      }),
    CustomerAccount.find({ "starlinkVesselIds.0": { $exists: true } })
      .select("accountNumber customer starlinkVesselIds")
      .lean(),
  ]);

  if (!slashResult.vessels) {
    return NextResponse.json(
      { vessels: [], error: slashResult.error ?? "Unable to load vessels from SLASH." },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  }

  const customerIds = Array.from(new Set(linkedAccounts.map((a) => a.customer.toString())));
  const customers =
    customerIds.length > 0
      ? await User.find({ _id: { $in: customerIds } }).select("name company").lean()
      : [];
  const customerNameById = new Map(customers.map((c) => [c._id.toString(), c.company || c.name]));

  const assignmentByVessel = new Map<
    string,
    { accountId: string; accountNumber: string; customerName: string | null }
  >();
  for (const account of linkedAccounts) {
    const accountId = account._id.toString();
    const customerName = customerNameById.get(account.customer.toString()) ?? null;
    for (const vesselId of account.starlinkVesselIds ?? []) {
      if (!vesselId || assignmentByVessel.has(vesselId)) continue;
      assignmentByVessel.set(vesselId, {
        accountId,
        accountNumber: account.accountNumber,
        customerName,
      });
    }
  }

  const vessels: VesselOption[] = slashResult.vessels.map((v) => {
    const assigned = assignmentByVessel.get(v.vesselId);
    const name = v.serviceLineNickname || v.vesselName || v.vesselId;
    return {
      vesselId: v.vesselId,
      name,
      vesselName: v.vesselName || "",
      serviceLineNickname: v.serviceLineNickname || "",
      serviceLineNumber: v.serviceLineNumber || "",
      vesselSerialNumber: v.vesselSerialNumber || "",
      serviceLineActive: Boolean(v.serviceLineActive),
      status: v.status || "",
      kitSerialNumbers: (v.userTerminals ?? []).map((t) => t.kitSerialNumber).filter(Boolean),
      assignedAccountId: assigned?.accountId ?? null,
      assignedAccountNumber: assigned?.accountNumber ?? null,
      assignedCustomerName: assigned?.customerName ?? null,
    };
  });

  // Show unassigned active vessels first, then unassigned inactive, then assigned;
  // alphabetical within each group so large fleets stay easy to scan.
  vessels.sort((a, b) => {
    const rank = (v: VesselOption) => (v.assignedAccountId ? 2 : v.serviceLineActive ? 0 : 1);
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });

  return NextResponse.json(
    { vessels, error: null },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}

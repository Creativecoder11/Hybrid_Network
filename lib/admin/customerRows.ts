import "server-only";
import type { Types } from "mongoose";
import type { CustomerRow } from "@/lib/types/admin";
import { toGB, type UsageTotals } from "@/lib/usage/aggregate";


type ProfileLean = {
  _id: Types.ObjectId;
  name: string;
  email: string;
  phone?: string | null;
  address?: string | null;
  company?: string | null;
  customerId?: string | null;
  customerCode?: string | null;
  status: CustomerRow["status"];
  createdAt?: Date;
  accountType?: CustomerRow["accountType"];
  contactPerson?: string | null;
  nidTradeLicense?: string | null;
  cardName?: string | null;
  iccid?: string | null;
  imei?: string | null;
  service?: string | null;
  vendor?: string | null;
  starlinkVesselId?: string | null;
  starlinkServiceLineNumber?: string | null;
  trackingEnabled?: boolean | null;
  network?: Partial<CustomerRow["network"]> | null;
};

/** Maps a Customer Profile document to the admin CustomerRow shape. */
export function toCustomerRow(
  c: ProfileLean,
  extras: {
    accountNumbers: string[];
    planName?: string;
    /** Summed over all of the customer's vessels. */
    usage?: UsageTotals | null;
    starlinkVesselId?: string | null;
  }
): CustomerRow {
  const usage = extras.usage;
  return {
    id: c._id.toString(),
    name: c.name,
    email: c.email,
    phone: c.phone ?? "",
    address: c.address ?? "",
    company: c.company ?? "",
    customerId: c.customerId ?? "",
    customerCode: extras.accountNumbers[0] ?? c.customerCode ?? "",
    trackingEnabled: c.trackingEnabled !== false,
    accountNumbers: extras.accountNumbers,
    status: c.status,
    createdAt: c.createdAt?.toISOString() ?? "",
    accountType: c.accountType ?? null,
    contactPerson: c.contactPerson ?? "",
    nidTradeLicense: c.nidTradeLicense ?? "",
    cardName: c.cardName ?? "",
    iccid: c.iccid ?? "",
    imei: c.imei ?? "",
    service: c.service ?? "",
    vendor: c.vendor ?? "",
    starlinkVesselId: c.starlinkVesselId || extras.starlinkVesselId || "",
    starlinkServiceLineNumber: c.starlinkServiceLineNumber ?? "",
    network: {
      originNumber: c.network?.originNumber ?? "",
      originCountry: c.network?.originCountry ?? "",
      originIpAddress: c.network?.originIpAddress ?? "",
      originRegion: c.network?.originRegion ?? "",
      originState: c.network?.originState ?? "",
      destinationNumber: c.network?.destinationNumber ?? "",
      destinationNetwork: c.network?.destinationNetwork ?? "",
      destinationCountry: c.network?.destinationCountry ?? "",
      destinationState: c.network?.destinationState ?? "",
    },
    planName: extras.planName ?? "",
    usage: usage
      ? {
          volumeDataGB: toGB(usage.volumeDataBytes),
          volumeMin: usage.volumeMin,
          volumeMsg: usage.volumeMsg,
          volumeInBundleGB: toGB(usage.volumeInBundleBytes),
          volumeOutBundleGB: toGB(usage.volumeOutBundleBytes),
          volumeTotalGB: toGB(usage.volumeTotalBytes),
          consumptionMoney: usage.consumptionMoney,
          consumptionDataGB: toGB(usage.consumptionDataBytes),
          consumptionMin: usage.consumptionMin,
          consumptionMsg: usage.consumptionMsg,
        }
      : null,
  };
}

/** Escapes user input for use inside a MongoDB $regex. */
export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

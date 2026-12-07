import { z } from "zod";
import { ACCOUNT_TYPES } from "@/models/User";
import { accountNumberField, accountPlansField } from "@/lib/validations/account";

export const networkInfoSchema = z.object({
  originNumber: z.string().optional().default(""),
  originCountry: z.string().optional().default(""),
  originIpAddress: z.string().optional().default(""),
  originRegion: z.string().optional().default(""),
  originState: z.string().optional().default(""),
  destinationNumber: z.string().optional().default(""),
  destinationNetwork: z.string().optional().default(""),
  destinationCountry: z.string().optional().default(""),
  destinationState: z.string().optional().default(""),
});

export const createCustomerSchema = z.object({
  name: z.string().trim().min(2, "Full name is required"),
  email: z.email("Enter a valid email"),
  phone: z.string().trim().min(1, "Phone number is required"),
  address: z.string().optional().default(""),
  company: z.string().optional().default(""),

  accountType: z.enum(ACCOUNT_TYPES, {
    message: "Account type is required",
  }),
  contactPerson: z.string().optional().default(""),
  nidTradeLicense: z.string().trim().optional().default(""),
  // Customer Account numbers (required, at least 1).
  accountNumbers: z
    .array(accountNumberField)
    .min(1, "At least one Customer Account number is required")
    .max(20),
  cardName: z.string().optional().default(""),
  iccid: z.string().optional().default(""),
  imei: z.string().optional().default(""),
  service: z.string().optional().default(""),
  vendor: z.string().optional().default(""),
  // Every Starlink vessel (terminal) linked to the first Customer Account. Parsed from a
  // comma / newline separated field; the legacy single "starlinkVesselId" is still accepted.
  starlinkVesselIds: z
    .array(z.string().trim().min(1).max(100))
    .min(1, "Link at least one Starlink terminal (Vessel ID)")
    .max(50, "An account can link at most 50 Starlink vessels"),
  starlinkServiceLineNumber: z.string().optional().default(""),
  trackingEnabled: z.boolean().optional().default(true),

  network: networkInfoSchema.optional(),

  // Service plans of the first Customer Account (at least one), each with its
  // static IP and the kits it covers.
  plans: accountPlansField.min(1, "Add at least one service plan for the first account."),
});
export type CreateCustomerInput = z.infer<typeof createCustomerSchema>;

export const updateCustomerSchema = createCustomerSchema.extend({
  id: z.string().min(1),
  /** Set when the form sent the first account's plan list; without it those plans are left alone. */
  plansSubmitted: z.boolean().default(false),
  // Editing may remove every plan, as the Accounts tab can.
  plans: accountPlansField.default([]),
  status: z.enum(["ACTIVE", "SUSPENDED", "INVITED"]).optional(),
});
export type UpdateCustomerInput = z.infer<typeof updateCustomerSchema>;

export const manualUsageSchema = z.object({
  customerId: z.string().min(1),
  customerAccountId: z.string().regex(/^[a-f0-9]{24}$/i, "Choose a Customer Account"),
  periodMonth: z.string().regex(/^\d{6}$/, "Format must be YYYYMM"),
  volumeDataBytes: z.coerce.number().min(0).optional(),
  volumeMin: z.coerce.number().min(0).optional(),
  volumeMsg: z.coerce.number().min(0).optional(),
  volumeInBundleBytes: z.coerce.number().min(0).optional(),
  volumeOutBundleBytes: z.coerce.number().min(0).optional(),
  volumeTotalBytes: z.coerce.number().min(0).optional(),
  consumptionMoney: z.coerce.number().min(0).optional(),
  consumptionDataBytes: z.coerce.number().min(0).optional(),
  consumptionMin: z.coerce.number().min(0).optional(),
  consumptionMsg: z.coerce.number().min(0).optional(),
});
export type ManualUsageInput = z.infer<typeof manualUsageSchema>;

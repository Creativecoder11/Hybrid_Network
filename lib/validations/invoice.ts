import { z } from "zod";

export const lineItemSchema = z.object({
  description: z.string().min(1),
  quantity: z.coerce.number().min(0).default(1),
  unit: z.string().optional().default(""),
  unitPrice: z.coerce.number().min(0).default(0),
});

export const createInvoiceSchema = z
  .object({
    customerId: z.string().min(1),
    customerAccountId: z.string().optional().nullable(),
    /** null = one itemized bill for every vessel on the account. */
    vesselId: z.string().trim().max(100).optional().nullable(),
    periodMonth: z.string().regex(/^\d{4}(0[1-9]|1[0-2])$/, "Format must be YYYYMM"),
    dueDate: z.string().min(1),
    /** The calculated total is billed unless this is explicitly switched on. */
    manualOverride: z.boolean().default(false),
    overrideAmount: z.coerce.number().min(0).optional(),
    /** Subtotal the admin saw in the preview; creation stops if it has changed. */
    expectedSubtotal: z.coerce.number().min(0).optional(),
    /** Bill again although another invoice already covers the vessel and period. */
    allowDuplicate: z.boolean().default(false),
    status: z.enum(["DRAFT", "SENT", "DUE", "OVERDUE", "PAID", "CANCELLED"]).optional(),
    extraLineItems: z.array(lineItemSchema).optional().default([]),
    taxRate: z.coerce.number().min(0).max(100).optional(),
  })
  .refine((d) => !d.manualOverride || d.overrideAmount !== undefined, {
    message: "Enter the amount to bill instead of the calculated total.",
    path: ["overrideAmount"],
  });
export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;

/** The override to apply: an amount counts only when the override is switched on. */
export function resolveManualOverride(d: Pick<CreateInvoiceInput, "manualOverride" | "overrideAmount">): number | null {
  return d.manualOverride ? (d.overrideAmount ?? null) : null;
}

export const markPaidSchema = z.object({
  invoiceId: z.string().min(1),
  paymentMethod: z.string().min(1, "Payment method is required"),
  paidDate: z.string().min(1),
});
export type MarkPaidInput = z.infer<typeof markPaidSchema>;

export const updateInvoiceSchema = z.object({
  invoiceId: z.string().min(1),
  periodMonth: z.string().regex(/^\d{6}$/, "Format must be YYYYMM"),
  dueDate: z.string().min(1),
  amount: z.coerce.number().min(0),
  status: z.enum(["DRAFT", "SENT", "DUE", "OVERDUE", "PAID", "CANCELLED"]),
});
export type UpdateInvoiceInput = z.infer<typeof updateInvoiceSchema>;

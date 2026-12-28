import type { InvoiceVesselSummary } from "@/lib/billing/vesselLines";

export type InvoiceListRow = {
  id: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  customerCode: string;
  cardName: string;
  vendor: string;
  planName: string;
  usageGB: number;
  periodMonth: string;
  issueDate: string;
  dueDate: string;
  subtotal: number;
  total: number;
  currency: string;
  status: "DRAFT" | "SENT" | "DUE" | "OVERDUE" | "PAID" | "CANCELLED";
};

export type InvoiceLineItemDetail = {
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  amount: number;
  // Present only on line items generated from a priced CDR charge record —
  // admin-only audit trail, never shown on customer-facing views/PDF.
  cdrIdentifier?: string;
  wholesaleAmount?: number | null;
  retailPlanName?: string;
  pricingMethod?: string;
  markupPercent?: number | null;
  fixedPrice?: number | null;
};

export type InvoiceDetail = InvoiceListRow & {
  customerEmail: string;
  lineItems: InvoiceLineItemDetail[];
  /** Charges per vessel; empty for CDR bills and bills from before vessel billing. */
  vessels: InvoiceVesselSummary[];
  taxLabel: string;
  taxRate: number;
  taxAmount: number;
  paidDate: string | null;
  paymentMethod: string;
  sentAt: string | null;
};

export type TrashedInvoiceRow = {
  id: string;
  invoiceNumber: string;
  customerName: string;
  customerCode: string;
  total: number;
  currency: string;
  status: InvoiceListRow["status"];
  deletedAt: string;
};

/** One Customer Account with at least one active plan that can be billed. */
export type BillableCustomerOption = {
  id: string;
  accountId: string;
  label: string;
  customerCode: string;
  customerSince: string;
  /** Unique plan names on the account, e.g. "Plan A +1". */
  planLabel: string;
  /** Vessels with an active plan. Empty when the account still has an account-level plan. */
  vessels: { vesselId: string; vesselName: string; planName: string; planSpecLabel: string; monthlyPrice: number; currency: string }[];
};

/** Calculated bill for an account or vessel, before tax and any manual override. */
export type BillingPreview = {
  currency: string;
  taxRate: number;
  taxLabel: string;
  subtotal: number;
  warnings: string[];
  vessels: {
    vesselId: string;
    vesselName: string;
    planName: string;
    dataAllowanceGB: number | null;
    /** null when nothing is recorded for the period. */
    usedGB: number | null;
    usedVoiceMin: number;
    lines: { description: string; amount: number }[];
    subtotal: number;
    /** Invoices that already charge this vessel for the same period. */
    alreadyBilledIn: string[];
  }[];
};

export type BillingStats = {
  billedThisCycle: number;
  billedTrendPct: number;
  collected: number;
  collectionRate: number;
  pendingReviewAmount: number;
  pendingReviewCount: number;
  overdueAmount: number;
  overdueCount: number;
  cycleLabel: string;
  cycleDaysLeft: number;
};

export type RecurringCustomerOption = {
  id: string;
  accountId: string;
  label: string;
  customerCode: string;
  customerSince: string;
  planName: string;
  planMonthlyPrice: number;
  planCurrency: string;
};

export type RecurringInvoiceRow = {
  id: string;
  customerId: string;
  customerName: string;
  accountNumber: string;
  description: string;
  amount: number;
  currency: string;
  termMonths: number;
  cyclesGenerated: number;
  billingDay: number;
  paymentTermsDays: number;
  autoSend: boolean;
  startDate: string;
  nextIssueDate: string | null;
  endDate: string | null;
  status: "ACTIVE" | "PAUSED" | "COMPLETED" | "CANCELLED";
  lastError: string;
  createdAt: string;
};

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

/** One Customer Account with an active subscription that can be billed. */
/** One plan on a billable account, as shown in the Create Bill form. */
export type BillablePlanSummary = {
  name: string;
  specLabel: string;
  /** Base price + additional cost. */
  monthlyPrice: number;
  currency: string;
};

/** One Customer Account with at least one active plan. */
export type BillableCustomerOption = {
  id: string;
  accountId: string;
  label: string;
  customerCode: string;
  customerSince: string;
  /** First (oldest) plan's id. */
  planId: string;
  /** Every plan's name, e.g. "Starlink 500GB + Voice". */
  planName: string;
  planProvider: string;
  planSpecLabel: string;
  /** All plans' monthly total. */
  planMonthlyPrice: number;
  planCurrency: string;
  plans: BillablePlanSummary[];
  /** The plans use different currencies, so they can't go on one bill. */
  mixedCurrency: boolean;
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
  // Expected date of the final invoice (moves later if the schedule is paused).
  endDate: string | null;
  status: "ACTIVE" | "PAUSED" | "COMPLETED" | "CANCELLED";
  lastError: string;
  createdAt: string;
};

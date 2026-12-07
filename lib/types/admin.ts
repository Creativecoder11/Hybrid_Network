export type NetworkInfo = {
  originNumber: string;
  originCountry: string;
  originIpAddress: string;
  originRegion: string;
  originState: string;
  destinationNumber: string;
  destinationNetwork: string;
  destinationCountry: string;
  destinationState: string;
};

export type CustomerRow = {
  id: string;
  name: string;
  email: string;
  phone: string;
  address: string;
  company: string;
  customerId: string;
  customerCode: string;
  trackingEnabled?: boolean;
  /** Customer Account numbers (Customer Codes) owned by this profile. */
  accountNumbers: string[];
  status: "ACTIVE" | "SUSPENDED" | "INVITED";
  createdAt: string;
  accountType: "BUSINESS_ENTERPRISE" | "INDIVIDUAL" | "GOVERNMENT" | null;
  contactPerson: string;
  nidTradeLicense: string;
  cardName: string;
  iccid: string;
  imei: string;
  service: string;
  vendor: string;
  /** First linked vessel (legacy single-value field); see starlinkVesselIds for all of them. */
  starlinkVesselId: string;
  /** Every Starlink vessel linked to the first Customer Account. */
  starlinkVesselIds: string[];
  /** Kit serials / ICCIDs on the first Customer Account. */
  iccids: string[];
  starlinkServiceLineNumber: string;
  network: NetworkInfo;
  /** Newest active plan on the first account. */
  planId: string;
  planName: string;
  staticIp: string;
  /** Every active plan on the first account, oldest first: the plans the Edit Customer form manages. */
  firstAccountPlans: AccountPlanRow[];
  /** Every active plan across all the customer's accounts, oldest first. */
  planNames: string[];
  usage: {
    volumeDataGB: number;
    volumeMin: number;
    volumeMsg: number;
    volumeInBundleGB: number;
    volumeOutBundleGB: number;
    volumeTotalGB: number;
    consumptionMoney: number;
    consumptionDataGB: number;
    consumptionMin: number;
    consumptionMsg: number;
  } | null;
};

export type PlanOption = {
  id: string;
  name: string;
  provider: string;
  monthlyPrice: number;
  currency: string;
  sharedRatio: string;
  speedMbps: number | null;
};

export type CustomerStats = {
  total: number;
  active: number;
  activeRate: number;
  overdueCount: number;
  overdueAmount: number;
  suspended: number;
  suspendedRate: number;
};

export type SubscriptionRow = {
  id: string;
  accountNumber: string;
  planName: string;
  planProvider: string;
  monthlyPrice: number;
  currency: string;
  status: "ACTIVE" | "PAUSED" | "CANCELLED";
  startDate: string;
  endDate: string | null;
  staticIp: string;
  terminalIds: string[];
};

export type UsageHistoryRow = {
  accountId: string;
  accountNumber: string;
  periodMonth: string;
  volumeDataGB: number;
  volumeMin: number;
  volumeMsg: number;
  volumeInBundleGB: number;
  volumeOutBundleGB: number;
  volumeTotalGB: number;
  consumptionMoney: number;
  consumptionDataGB: number;
  consumptionMin: number;
  consumptionMsg: number;
  source: "CDR" | "MANUAL" | "CDR+MANUAL";
  currency: string;
};

export type InvoiceRow = {
  id: string;
  invoiceNumber: string;
  accountNumber: string;
  periodMonth: string;
  issueDate: string;
  dueDate: string;
  total: number;
  currency: string;
  status: "DRAFT" | "SENT" | "DUE" | "OVERDUE" | "PAID" | "CANCELLED";
};

export type CdrRecordRow = {
  id: string;
  cdrId: string;
  accountNumber: string;
  productCode: string;
  startCdr: string | null;
  period: string;
  volumeDataGB: number;
  volumeTotalGB: number;
  cardName: string;
  service: string;
  priceTotal: number;
  currency: string;
};

export type ActivityLogRow = {
  id: string;
  actorName: string;
  action: string;
  meta: Record<string, unknown>;
  createdAt: string;
};

export type CustomerDetail = CustomerRow & {
  subscriptions: SubscriptionRow[];
  mustChangePassword: boolean;
  tempPasswordExpiresAt: string | null;
};

/** One active plan (Subscription) on a Customer Account. */
export type AccountPlanRow = {
  subscriptionId: string;
  planId: string;
  planName: string;
  /** Base price + additional cost. */
  monthlyPrice: number;
  currency: string;
  staticIp: string;
  /** Kits the plan covers; empty = every kit on the account. */
  kits: string[];
};

/** A Customer Account (account number = Customer Code) on the admin customer page. */
export type CustomerAccountRow = {
  id: string;
  accountNumber: string;
  name: string;
  status: "ACTIVE" | "SUSPENDED" | "CLOSED";
  starlinkVesselIds: string[];
  /**
   * One entry per linked vessel, in starlinkVesselIds order: its name from Starlink (null when it
   * couldn't be read) and this account's kits that sit on that vessel.
   */
  linkedVessels: { vesselId: string; name: string | null; kits: string[] }[];
  /** Kits on the account that couldn't be matched to one of its vessels. */
  otherKits: string[];
  slashAccountNumber: string;
  iccids: string[];
  cardName: string;
  allowedProductCodes: string[];
  notes: string;
  /** Active plans on the account, oldest first. */
  plans: AccountPlanRow[];
  invoiceCount: number;
  createdAt: string;
};

/** A customer portal login (primary login or additional user) on the admin customer page. */
export type PortalUserRow = {
  id: string;
  name: string;
  email: string;
  phone: string;
  status: "ACTIVE" | "SUSPENDED" | "INVITED";
  isPrimary: boolean;
  mustChangePassword: boolean;
  tempPasswordExpiresAt: string | null;
  /** Invited, and the temporary password has expired (computed on the server). */
  invitationExpired: boolean;
  lastLoginAt: string | null;
  accountAccessAll: boolean;
  accountAccess: string[];
  createdAt: string;
};

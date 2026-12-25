import type { Metadata } from "next";
import { connectDB } from "@/lib/db/connect";
import { Invoice } from "@/models/Invoice";
import { User, CUSTOMER_PROFILE_FILTER } from "@/models/User";
import { Subscription } from "@/models/Subscription";
import { UsageRecord } from "@/models/UsageRecord";
import { getCurrentUser } from "@/lib/auth/dal";
import { syncOverdueStatuses } from "@/lib/billing/statusSync";
import { getBillingStats, buildPlanSpecLabel } from "@/lib/billing/billingStats";
import { invoiceVesselHeadline, planLabel } from "@/lib/billing/vesselLines";
import { aggregateByPeriod, toGB } from "@/lib/usage/aggregate";
import { BillingPageClient } from "@/components/admin/BillingPageClient";
import type { BillableCustomerOption, InvoiceListRow, TrashedInvoiceRow } from "@/lib/types/billing";

export const metadata: Metadata = {
  title: "Billing | Hybrid Networks Admin",
};

export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const status = typeof sp.status === "string" ? sp.status : "ALL";
  const customerId = typeof sp.customerId === "string" ? sp.customerId : "";
  const period = typeof sp.period === "string" ? sp.period : "";
  const q = typeof sp.q === "string" ? sp.q : "";
  const sort = typeof sp.sort === "string" ? sp.sort : "date_desc";

  await syncOverdueStatuses();
  await connectDB();

  const currentUser = await getCurrentUser();
  const canDelete = currentUser?.role === "SUPER_ADMIN";
  const trashMode = sp.trash === "1" && canDelete;

  const trashInvoices = trashMode
    ? await Invoice.find({ deletedAt: { $ne: null } })
        .sort({ deletedAt: -1 })
        .limit(200)
        .populate("customer")
        .lean()
    : [];

  const trashRows: TrashedInvoiceRow[] = trashInvoices.map((inv) => {
    const customer = inv.customer as unknown as { name?: string; customerCode?: string } | null;
    return {
      id: inv._id.toString(),
      invoiceNumber: inv.invoiceNumber,
      customerName: customer?.name ?? "Unknown",
      customerCode: customer?.customerCode ?? "",
      total: inv.total,
      currency: inv.currency ?? "USD",
      status: inv.status,
      deletedAt: (inv.deletedAt as Date).toISOString(),
    };
  });

  const filter: Record<string, unknown> = {};
  if (status !== "ALL") filter.status = status;
  if (customerId) filter.customer = customerId;
  if (period) filter.periodMonth = period;

  const sortSpec: Record<string, 1 | -1> =
    sort === "date_asc"
      ? { issueDate: 1 }
      : sort === "amount_desc"
        ? { total: -1 }
        : sort === "amount_asc"
          ? { total: 1 }
          : { issueDate: -1 };

  const [invoices, stats, customers] = await Promise.all([
    Invoice.find(filter).sort(sortSpec).limit(200).populate("customer").lean(),
    getBillingStats(),
    User.find(CUSTOMER_PROFILE_FILTER).sort({ name: 1 }).lean(),
  ]);

  const activeSubs = await Subscription.find({
    customer: { $in: customers.map((c) => c._id) },
    status: "ACTIVE",
  })
    .populate("plan")
    .populate("customerAccount", "accountNumber")
    .lean();

  // Fallbacks for bills without vessel lines (created before vessel billing, or
  // from CDR charges): the account's current plans and its total usage.
  const planNamesByAccount = new Map<string, string[]>();
  for (const s of activeSubs) {
    const accountId = (s.customerAccount as unknown as { _id: { toString(): string } } | null)?._id.toString();
    const plan = s.plan as unknown as { name: string } | null;
    if (accountId && plan) planNamesByAccount.set(accountId, [...(planNamesByAccount.get(accountId) ?? []), plan.name]);
  }

  const usageRecords = await UsageRecord.find({
    customer: { $in: customers.map((c) => c._id) },
  }).lean();
  const usageRowsByAccount = new Map<string, typeof usageRecords>();
  for (const u of usageRecords) {
    const key = u.customerAccount?.toString() ?? u.customer.toString();
    const list = usageRowsByAccount.get(key);
    if (list) list.push(u);
    else usageRowsByAccount.set(key, [u]);
  }
  const accountUsageGB = (accountKey: string, periodMonth: string) =>
    toGB(aggregateByPeriod(usageRowsByAccount.get(accountKey) ?? []).get(periodMonth)?.volumeDataBytes);

  let rows: InvoiceListRow[] = invoices.map((inv) => {
    const customer = inv.customer as unknown as {
      _id: string;
      name: string;
      customerCode?: string;
      vendor?: string;
      cardName?: string;
    } | null;
    const cid = customer?._id?.toString() ?? "";
    const accountKey = inv.customerAccount?.toString() ?? cid;
    const billed = invoiceVesselHeadline(inv.lineItems);
    return {
      id: inv._id.toString(),
      invoiceNumber: inv.invoiceNumber,
      customerId: cid,
      customerName: customer?.name ?? "Unknown",
      customerCode: inv.accountNumber || customer?.customerCode || "",
      vendor: customer?.vendor ?? "--",
      cardName: customer?.cardName ?? "--",
      planName: (billed?.planName ?? planLabel(planNamesByAccount.get(accountKey) ?? [])) || "--",
      usageGB: billed?.usageGB ?? accountUsageGB(accountKey, inv.periodMonth),
      periodMonth: inv.periodMonth,
      issueDate: (inv.issueDate as Date).toISOString(),
      dueDate: (inv.dueDate as Date).toISOString(),
      subtotal: inv.subtotal,
      total: inv.total,
      currency: inv.currency ?? "USD",
      status: inv.status,
    };
  });

  if (q.trim()) {
    const needle = q.trim().toLowerCase();
    rows = rows.filter(
      (r) =>
        r.invoiceNumber.toLowerCase().includes(needle) ||
        r.customerName.toLowerCase().includes(needle) ||
        r.customerCode.toLowerCase().includes(needle) ||
        r.cardName.toLowerCase().includes(needle)
    );
  }

  // One option per Customer Account, listing its vessels with an active plan.
  const customerById = new Map(customers.map((c) => [c._id.toString(), c]));
  const optionByAccount = new Map<string, BillableCustomerOption>();
  for (const s of activeSubs) {
    const c = customerById.get(s.customer.toString());
    const account = s.customerAccount as unknown as { _id: { toString(): string }; accountNumber: string } | null;
    const plan = s.plan as unknown as {
      name: string;
      provider: string;
      monthlyPrice: number;
      currency?: string | null;
      speedMbps?: number | null;
      sharedRatio?: string | null;
      dataAllowanceGB?: number | null;
    } | null;
    if (!c || !account || !plan) continue;
    const accountId = account._id.toString();
    const option = optionByAccount.get(accountId) ?? {
      id: c._id.toString(),
      accountId,
      label: `${c.name} (${account.accountNumber})`,
      customerCode: account.accountNumber,
      customerSince: (c.createdAt as Date).toISOString(),
      planLabel: planLabel(planNamesByAccount.get(accountId) ?? []),
      vessels: [],
    };
    if (s.vesselId) {
      option.vessels.push({
        vesselId: s.vesselId,
        vesselName: s.vesselName ?? "",
        planName: plan.name,
        planSpecLabel: buildPlanSpecLabel(plan),
        monthlyPrice: plan.monthlyPrice,
        currency: plan.currency ?? "USD",
      });
    }
    optionByAccount.set(accountId, option);
  }
  const customerOptions = Array.from(optionByAccount.values());

  return (
    <div className="space-y-6">
      <BillingPageClient
        rows={rows}
        status={status}
        customerId={customerId}
        period={period}
        q={q}
        sort={sort}
        stats={stats}
        customerOptions={customerOptions}
        allCustomers={customers.map((c) => ({ id: c._id.toString(), label: c.name }))}
        canDelete={canDelete}
        trashMode={trashMode}
        trashRows={trashRows}
      />
    </div>
  );
}

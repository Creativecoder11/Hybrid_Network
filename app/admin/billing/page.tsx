import type { Metadata } from "next";
import { connectDB } from "@/lib/db/connect";
import { Invoice } from "@/models/Invoice";
import { User, CUSTOMER_PROFILE_FILTER } from "@/models/User";
import { Subscription } from "@/models/Subscription";
import { UsageRecord } from "@/models/UsageRecord";
import { getCurrentUser } from "@/lib/auth/dal";
import { syncOverdueStatuses } from "@/lib/billing/statusSync";
import { runDueRecurringInvoicesSafely } from "@/lib/billing/recurring";
import { getBillingStats } from "@/lib/billing/billingStats";
import { toBillableOptions } from "@/lib/billing/billableOptions";
import { joinPlanNames } from "@/lib/plans/accountPlans";
import { BillingPageClient } from "@/components/admin/BillingPageClient";
import type { BillableCustomerOption, InvoiceListRow, TrashedInvoiceRow } from "@/lib/types/billing";

const GB = 1_000_000_000;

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

  await runDueRecurringInvoicesSafely();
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

  // Every active plan's name per account, oldest first.
  const planNamesByAccount = new Map<string, string[]>();
  for (const s of [...activeSubs].sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0))) {
    const plan = s.plan as unknown as { name?: string } | null;
    if (!s.customerAccount || !plan?.name) continue;
    const key = (s.customerAccount as unknown as { _id: { toString(): string } })._id.toString();
    planNamesByAccount.set(key, [...(planNamesByAccount.get(key) ?? []), plan.name]);
  }

  const usageRecords = await UsageRecord.find({
    customer: { $in: customers.map((c) => c._id) },
  }).lean();
  const usageByAccountPeriod = new Map(
    usageRecords.map((u) => [`${u.customerAccount?.toString() ?? u.customer.toString()}|${u.periodMonth}`, u.volumeDataBytes ?? 0])
  );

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
    const planNames = planNamesByAccount.get(accountKey) ?? [];
    return {
      id: inv._id.toString(),
      invoiceNumber: inv.invoiceNumber,
      customerId: cid,
      customerName: customer?.name ?? "Unknown",
      customerCode: inv.accountNumber || customer?.customerCode || "",
      vendor: customer?.vendor ?? "--",
      cardName: customer?.cardName ?? "--",
      planName: planNames.length > 0 ? joinPlanNames(planNames) : "--",
      usageGB: Math.round(((usageByAccountPeriod.get(`${accountKey}|${inv.periodMonth}`) ?? 0) / GB) * 100) / 100,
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

  // One option per Customer Account with at least one active plan.
  const customerOptions: BillableCustomerOption[] = toBillableOptions(customers, activeSubs);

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

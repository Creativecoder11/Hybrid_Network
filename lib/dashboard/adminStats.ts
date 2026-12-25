import "server-only";
import { connectDB } from "@/lib/db/connect";
import { User, CUSTOMER_PROFILE_FILTER } from "@/models/User";
import { Invoice } from "@/models/Invoice";
import { Subscription } from "@/models/Subscription";
import { UsageRecord } from "@/models/UsageRecord";
import { CdrBatch } from "@/models/CdrBatch";
import { invoiceVesselHeadline, planLabel } from "@/lib/billing/vesselLines";
import { currentPeriodMonth, daysLeftInMonth, periodStart, shiftPeriodMonth } from "@/lib/usage/period";
import { aggregateByPeriod, toGB } from "@/lib/usage/aggregate";
import type { AdminDashboardStats, OutstandingBillRow, RevenuePoint, TopCustomerRow } from "@/lib/types/dashboard";

export async function getAdminDashboardStats(): Promise<AdminDashboardStats> {
  await connectDB();

  const now = new Date();
  const currentPeriod = currentPeriodMonth(now);
  const currentMonthStart = periodStart(currentPeriod);
  const prevMonthStart = periodStart(shiftPeriodMonth(currentPeriod, -1));

  const [
    totalCustomers,
    totalCustomersPrevMonth,
    activeCustomers,
    monthlyRevenueAgg,
    prevMonthRevenueAgg,
    outstandingAgg,
    lastBatch,
    outstandingInvoices,
    paidInvoicesLast12mo,
    currentPeriodInvoices,
    planRevenueAgg,
  ] = await Promise.all([
    User.countDocuments(CUSTOMER_PROFILE_FILTER),
    User.countDocuments({ ...CUSTOMER_PROFILE_FILTER, createdAt: { $lt: currentMonthStart } }),
    User.countDocuments({ ...CUSTOMER_PROFILE_FILTER, status: "ACTIVE" }),
    Invoice.aggregate([
      { $match: { status: "PAID", paidDate: { $gte: currentMonthStart } } },
      { $group: { _id: null, total: { $sum: "$total" } } },
    ]),
    Invoice.aggregate([
      { $match: { status: "PAID", paidDate: { $gte: prevMonthStart, $lt: currentMonthStart } } },
      { $group: { _id: null, total: { $sum: "$total" } } },
    ]),
    Invoice.aggregate([
      { $match: { status: { $in: ["DUE", "OVERDUE"] } } },
      { $group: { _id: null, total: { $sum: "$total" }, count: { $sum: 1 } } },
    ]),
    CdrBatch.findOne().sort({ createdAt: -1 }).lean(),
    Invoice.find({ status: { $in: ["DUE", "OVERDUE"] } })
      .sort({ dueDate: 1 })
      .limit(8)
      .populate("customer")
      .lean(),
    Invoice.find({ status: "PAID", paidDate: { $gte: periodStart(shiftPeriodMonth(currentPeriod, -11)) } }).lean(),
    Invoice.find({ periodMonth: currentPeriod, status: { $ne: "CANCELLED" } }).populate("customer").lean(),
    Invoice.find({ status: "PAID", paidDate: { $gte: currentMonthStart } })
      .populate({ path: "subscription", populate: { path: "plan" } })
      .lean(),
  ]);

  // ----- Revenue series: last 12 months of collected (PAID) revenue -----
  // (fetched as 12 so the dashboard's period selector can slice to 3/6/12 client-side)
  const revenueByMonth = new Map<string, number>();
  for (let i = 11; i >= 0; i--) {
    revenueByMonth.set(shiftPeriodMonth(currentPeriod, -i), 0);
  }
  for (const inv of paidInvoicesLast12mo) {
    const key = currentPeriodMonth(inv.paidDate as Date);
    if (revenueByMonth.has(key)) {
      revenueByMonth.set(key, (revenueByMonth.get(key) ?? 0) + inv.total);
    }
  }
  const revenueSeries: RevenuePoint[] = Array.from(revenueByMonth.entries()).map(([month, revenue]) => ({
    month,
    revenue,
  }));

  // ----- Shared: active subscription -> plan name, for every customer touched above -----
  const outstandingCustomerIds = outstandingInvoices
    .map((inv) => (inv.customer as unknown as { _id: string })?._id)
    .filter(Boolean);
  const topPeriodCustomerIds = currentPeriodInvoices
    .map((inv) => (inv.customer as unknown as { _id: string })?._id)
    .filter(Boolean);
  const allCustomerIds = [...outstandingCustomerIds, ...topPeriodCustomerIds];

  const [activeSubs, usageRecords] = await Promise.all([
    Subscription.find({ customer: { $in: allCustomerIds }, status: "ACTIVE" }).populate("plan").lean(),
    UsageRecord.find({
      customer: { $in: outstandingCustomerIds },
      periodMonth: { $in: outstandingInvoices.map((i) => i.periodMonth) },
    }).lean(),
  ]);
  const planNamesByCustomer = new Map<string, string[]>();
  for (const s of activeSubs) {
    const name = (s.plan as unknown as { name: string } | null)?.name;
    const key = s.customer.toString();
    if (name) planNamesByCustomer.set(key, [...(planNamesByCustomer.get(key) ?? []), name]);
  }
  const customerPlanLabel = (customerId: string) => planLabel(planNamesByCustomer.get(customerId) ?? []);

  // ----- Top customers this period (by billed amount) -----
  const totalsByCustomer = new Map<string, { name: string; code: string; total: number }>();
  for (const inv of currentPeriodInvoices) {
    const customer = inv.customer as unknown as { _id: string; name: string; customerCode?: string } | null;
    if (!customer) continue;
    const key = customer._id.toString();
    const existing = totalsByCustomer.get(key) ?? { name: customer.name, code: customer.customerCode ?? "", total: 0 };
    existing.total += inv.total;
    totalsByCustomer.set(key, existing);
  }
  const topCustomers: TopCustomerRow[] = Array.from(totalsByCustomer.entries())
    .map(([id, v]) => ({
      id,
      name: v.name,
      customerCode: v.code,
      planName: customerPlanLabel(id),
      total: v.total,
      currency: "USD",
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 5);

  // ----- Outstanding bills table -----
  const outstandingBills: OutstandingBillRow[] = outstandingInvoices.map((inv) => {
    const customer = inv.customer as unknown as {
      _id: string;
      name: string;
      customerCode?: string;
      vendor?: string;
      cardName?: string;
    } | null;
    const customerId = customer?._id?.toString() ?? "";
    // What was billed; older and CDR bills fall back to the account's records.
    const billed = invoiceVesselHeadline(inv.lineItems);
    const accountUsage = usageRecords.filter(
      (u) => u.customer.toString() === customerId && u.customerAccount?.toString() === inv.customerAccount?.toString()
    );
    return {
      id: inv._id.toString(),
      invoiceNumber: inv.invoiceNumber,
      customerId,
      customerName: customer?.name ?? "Unknown",
      customerCode: customer?.customerCode ?? "",
      planName: (billed?.planName ?? customerPlanLabel(customerId)) || "--",
      vendor: customer?.vendor ?? "--",
      cardName: customer?.cardName ?? "--",
      periodMonth: inv.periodMonth,
      usageGB: billed?.usageGB ?? toGB(aggregateByPeriod(accountUsage).get(inv.periodMonth)?.volumeDataBytes),
      total: inv.total,
      currency: inv.currency ?? "USD",
      status: inv.status as "DUE" | "OVERDUE",
    };
  });

  // ----- Revenue by plan (this month's collections) -----
  const planTotals = new Map<string, number>();
  for (const inv of planRevenueAgg) {
    // A consolidated bill spans several plans: split its total by line item.
    if (inv.subtotal > 0 && inv.lineItems.some((li) => li.planName)) {
      for (const li of inv.lineItems) {
        const name = li.planName || "Other";
        planTotals.set(name, (planTotals.get(name) ?? 0) + (li.amount * inv.total) / inv.subtotal);
      }
      continue;
    }
    const plan = (inv.subscription as unknown as { plan: { name: string } | null })?.plan;
    const name = plan?.name ?? "No Plan";
    planTotals.set(name, (planTotals.get(name) ?? 0) + inv.total);
  }
  const revenueByPlan = Array.from(planTotals.entries())
    .map(([planName, total]) => ({ planName, total, currency: "USD" }))
    .sort((a, b) => b.total - a.total);

  // ----- Revenue by usage type (this month's collections, from line item descriptions) -----
  const typeTotals = new Map<string, number>();
  const addType = (label: string, amount: number) => typeTotals.set(label, (typeTotals.get(label) ?? 0) + amount);
  for (const inv of planRevenueAgg) {
    for (const li of inv.lineItems) {
      if (li.description.includes("Data Overage")) addType("Data Overage", li.amount);
      else if (li.description.includes("Voice Overage")) addType("Voice Overage", li.amount);
      else if (li.description.includes("Monthly Subscription")) addType("Plan Subscriptions", li.amount);
      else addType("Other", li.amount);
    }
  }
  const revenueByUsageType = Array.from(typeTotals.entries())
    .map(([label, total]) => ({ label, total }))
    .sort((a, b) => b.total - a.total);

  // ----- Billing cycle: days remaining in the current calendar month -----
  const billingCycleDaysLeft = daysLeftInMonth(now);

  return {
    monthlyRevenue: monthlyRevenueAgg[0]?.total ?? 0,
    monthlyRevenuePrevMonth: prevMonthRevenueAgg[0]?.total ?? 0,
    outstandingCount: outstandingAgg[0]?.count ?? 0,
    outstandingAmount: outstandingAgg[0]?.total ?? 0,
    totalCustomers,
    totalCustomersPrevMonth,
    activeCustomers,
    activeRate: totalCustomers > 0 ? (activeCustomers / totalCustomers) * 100 : 0,
    billingCycleDaysLeft,
    lastCdrBatch: lastBatch
      ? {
          fileName: lastBatch.fileName,
          status: lastBatch.status,
          createdAt: (lastBatch.createdAt as Date | undefined)?.toISOString() ?? "",
          matchedRows: lastBatch.matchedRows,
        }
      : null,
    revenueSeries,
    topCustomers,
    outstandingBills,
    revenueByPlan,
    revenueByUsageType,
  };
}

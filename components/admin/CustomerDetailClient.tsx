"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Pencil,
  Mail,
  Ban,
  CheckCircle2,
  Trash2,
  ArrowLeft,
  Radio,
  Plus,
  Building2,
  UserPlus,
  KeyRound,
  Satellite,
  RefreshCw,
  MonitorPlay,
  LifeBuoy,
} from "lucide-react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Tabs } from "@/components/ui/Tabs";
import { TableContainer, Table, THead, TBody, TR, TH, TD } from "@/components/ui/Table";
import { EmptyState } from "@/components/ui/EmptyState";
import { CustomerFormModal } from "@/components/admin/CustomerFormModal";
import { UsageHistoryEditModal } from "@/components/admin/UsageHistoryEditModal";
import { CustomerAccountFormModal } from "@/components/admin/CustomerAccountFormModal";
import { VesselPlanModal } from "@/components/admin/VesselPlanModal";
import { PortalUserModal } from "@/components/admin/PortalUserModal";
import { AdminNewTicketModal } from "@/components/admin/AdminNewTicketModal";
import { DeleteConfirmModal } from "@/components/ui/DeleteConfirmModal";
import { Switch } from "@/components/ui/Switch";
import {
  deleteCustomerAction,
  resendInviteAction,
  suspendCustomerAction,
  reactivateCustomerAction,
  setCustomerTrackingAction,
} from "@/lib/actions/customers";
import { deleteCustomerAccountAction, syncCustomerUsageAction } from "@/lib/actions/accounts";
import { startPortalPreviewAction } from "@/lib/actions/portalPreview";
import {
  deletePortalUserAction,
  reinvitePortalUserAction,
  setPortalUserSuspendedAction,
} from "@/lib/actions/portalUsers";
import { displayOrDash, formatCurrency, formatDate, formatDateTime, formatPeriodMonth } from "@/lib/utils/format";
import type {
  AccountVesselRow,
  ActivityLogRow,
  CdrRecordRow,
  CustomerAccountRow,
  CustomerDetail,
  InvoiceRow,
  PlanOption,
  PortalUserRow,
  UsageHistoryRow,
  UsageTotalRow,
} from "@/lib/types/admin";

const STATUS_LABEL: Record<CustomerDetail["status"], string> = {
  ACTIVE: "Active",
  SUSPENDED: "Suspended",
  INVITED: "Invited",
};

const ACCOUNT_TONE: Record<CustomerAccountRow["status"], "green" | "amber" | "neutral"> = {
  ACTIVE: "green",
  SUSPENDED: "amber",
  CLOSED: "neutral",
};
const STATUS_TONE: Record<CustomerDetail["status"], "green" | "amber" | "red"> = {
  ACTIVE: "green",
  SUSPENDED: "amber",
  INVITED: "red",
};

function accountPlanNames(a: CustomerAccountRow): string[] {
  const names = a.vessels.map((v) => v.planName).filter(Boolean);
  return Array.from(new Set(a.accountPlan ? [...names, a.accountPlan.planName] : names));
}

function InfoRow({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="flex items-center justify-between border-b border-line-soft py-2.5 last:border-0">
      <span className="text-xs text-text-muted">{label}</span>
      <span className="text-sm font-medium text-text-primary">{displayOrDash(value)}</span>
    </div>
  );
}

function ActionButton({
  icon: Icon,
  label,
  onClick,
  pending,
  tone = "neutral",
}: {
  icon: typeof Pencil;
  label: string;
  onClick: () => void;
  pending?: boolean;
  tone?: "neutral" | "red";
}) {
  return (
    <button
      onClick={onClick}
      disabled={pending}
      className={`flex w-full items-center gap-3 rounded-xl border border-line px-4 py-3 text-sm font-medium transition-colors disabled:opacity-50 ${
        tone === "red" ? "text-red hover:bg-red/10" : "text-text-secondary hover:bg-surface-raised"
      }`}
    >
      <Icon className="size-4" />
      {label}
    </button>
  );
}

export function CustomerDetailClient({
  customer,
  accounts,
  portalUsers,
  usageHistory,
  usageTotals,
  invoices,
  cdrRecords,
  activity,
  plans,
  canDelete,
}: {
  customer: CustomerDetail;
  accounts: CustomerAccountRow[];
  portalUsers: PortalUserRow[];
  usageHistory: UsageHistoryRow[];
  usageTotals: UsageTotalRow[];
  invoices: InvoiceRow[];
  cdrRecords: CdrRecordRow[];
  activity: ActivityLogRow[];
  plans: PlanOption[];
  canDelete: boolean;
}) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [editingUsage, setEditingUsage] = useState<UsageHistoryRow | "new" | null>(null);
  const [editingAccount, setEditingAccount] = useState<CustomerAccountRow | "new" | null>(null);
  const [editingUser, setEditingUser] = useState<PortalUserRow | "new" | null>(null);
  const [editingVessel, setEditingVessel] = useState<AccountVesselRow | null>(null);
  const vessels = accounts.flatMap((a) => a.vessels);
  const accountNumberById = new Map(accounts.map((a) => [a.id, a.accountNumber]));
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [newTicketOpen, setNewTicketOpen] = useState(false);
  const [trackingEnabled, setTrackingEnabled] = useState(customer.trackingEnabled !== false);
  const [isPreviewPending, startPreviewTransition] = useTransition();
  const [previewingUserId, setPreviewingUserId] = useState<string | null>(null);

  /**
   * Opens the customer portal read-only as this customer's main login, or as one
   * of its portal users. The action redirects on success; errors come back here.
   */
  function handlePreview(portalUserId?: string) {
    setPreviewingUserId(portalUserId ?? customer.id);
    startPreviewTransition(async () => {
      const result = await startPortalPreviewAction(customer.id, portalUserId ?? null);
      if (result?.error) {
        toast.error(result.error);
        setPreviewingUserId(null);
      }
    });
  }

  async function handleToggleTracking(nextVal: boolean) {
    const previous = trackingEnabled;
    setTrackingEnabled(nextVal);
    setPendingAction("toggle-tracking");
    const res = await setCustomerTrackingAction(customer.id, nextVal);
    setPendingAction(null);
    if (res?.error) {
      setTrackingEnabled(previous);
      toast.error(res.error);
    } else {
      toast.success(res?.success ?? `GPS Tracking ${nextVal ? "enabled" : "disabled"}.`);
      router.refresh();
    }
  }

  async function runAction(name: string, fn: () => Promise<{ error?: string; success?: string } | undefined>) {
    setPendingAction(name);
    const result = await fn();
    setPendingAction(null);
    if (result?.error) toast.error(result.error);
    else {
      toast.success(result?.success ?? "Done.");
      router.refresh();
    }
  }

  async function handleDelete() {
    setPendingAction("delete");
    const result = await deleteCustomerAction(customer.id);
    setPendingAction(null);
    if (result?.error) toast.error(result.error);
    else {
      toast.success(result?.success ?? "Customer deleted.");
      router.push("/admin/customers");
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/admin/customers"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-text-muted hover:text-text-primary"
        >
          <ArrowLeft className="size-3.5" />
          Back to Customers
        </Link>
      </div>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-3">
            <p className="text-xl font-bold">{customer.company || customer.name}</p>
            <Badge tone={STATUS_TONE[customer.status]}>{STATUS_LABEL[customer.status]}</Badge>
          </div>
          <span className="mt-1 text-sm text-text-muted">
            {customer.customerId} · {accounts.length} account{accounts.length === 1 ? "" : "s"} · {customer.email}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() => handlePreview()}
            loading={isPreviewPending && previewingUserId === customer.id}
            disabled={customer.status === "SUSPENDED" || isPreviewPending}
            title={
              customer.status === "SUSPENDED"
                ? "Reactivate the customer to preview their portal"
                : "Open the customer portal as this customer, read-only"
            }
          >
            <MonitorPlay className="size-4" />
            Preview Portal
          </Button>
          <Button onClick={() => setEditOpen(true)}>
            <Pencil className="size-4" />
            Edit Customer
          </Button>
        </div>
      </div>

      <Tabs
        tabs={[
          {
            key: "profile",
            label: "Profile",
            content: (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Card>
                  <CardContent className="pt-5">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wider text-accent-green">
                      User Information
                    </p>
                    <InfoRow label="Account Type" value={customer.accountType?.replace(/_/g, " / ")} />
                    <InfoRow label="Contact Person" value={customer.contactPerson} />
                    <InfoRow label="NID / Trade License" value={customer.nidTradeLicense} />
                    <InfoRow label="Phone" value={customer.phone} />
                    <InfoRow label="Address" value={customer.address} />
                    <InfoRow label="Company" value={customer.company} />
                    <InfoRow label="Primary Contact" value={customer.name} />
                    <InfoRow label="Customer Accounts" value={customer.accountNumbers.join(", ")} />
                    <InfoRow label="Card Name" value={customer.cardName} />
                    <InfoRow label="ICCID" value={customer.iccid} />
                    <InfoRow label="IMEI" value={customer.imei} />
                    <InfoRow label="Service" value={customer.service} />
                    <InfoRow label="Vendor" value={customer.vendor} />
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-5">
                    <p className="mb-2 text-xs font-bold uppercase tracking-wider text-accent-green">
                      Network Information
                    </p>
                    <InfoRow label="Origin Number" value={customer.network.originNumber} />
                    <InfoRow label="Origin Country" value={customer.network.originCountry} />
                    <InfoRow label="Origin IP Address" value={customer.network.originIpAddress} />
                    <InfoRow label="Origin Region" value={customer.network.originRegion} />
                    <InfoRow label="Origin State" value={customer.network.originState} />
                    <InfoRow label="Destination Number" value={customer.network.destinationNumber} />
                    <InfoRow label="Destination Network" value={customer.network.destinationNetwork} />
                    <InfoRow label="Destination Country" value={customer.network.destinationCountry} />
                    <InfoRow label="Destination State" value={customer.network.destinationState} />
                  </CardContent>
                </Card>
                {customer.usage && (
                  <Card className="lg:col-span-2">
                    <CardContent className="pt-5">
                      <p className="mb-3 text-xs font-bold uppercase tracking-wider text-accent-green">
                        Usage This Month, All Vessels
                      </p>
                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                        <div>
                          <p className="text-xs text-text-muted">Data Used</p>
                          <p className="text-lg font-semibold text-text-primary">
                            {customer.usage.volumeDataGB.toFixed(2)} GB
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-text-muted">In Bundle</p>
                          <p className="text-lg font-semibold text-text-primary">
                            {customer.usage.volumeInBundleGB.toFixed(2)} GB
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-text-muted">Voice Minutes</p>
                          <p className="text-lg font-semibold text-text-primary">{customer.usage.volumeMin}</p>
                        </div>
                        <div>
                          <p className="text-xs text-text-muted">SMS</p>
                          <p className="text-lg font-semibold text-text-primary">{customer.usage.volumeMsg}</p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )}
              </div>
            ),
          },
          {
            key: "accounts",
            label: `Accounts (${accounts.length})`,
            content: (
              <div className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-text-muted">
                    Each account number is a Customer Code used to allocate CDR records. Vessels are linked
                    to an account, and each vessel has its own plan.
                  </p>
                  <Button size="sm" onClick={() => setEditingAccount("new")}>
                    <Plus className="size-4" />
                    Add Account
                  </Button>
                </div>
                {accounts.length === 0 ? (
                  <EmptyState
                    icon={Building2}
                    title="No Customer Accounts"
                    description="Add the customer's account number(s). CDR records with an unknown Customer Code stay unallocated until the account exists."
                  />
                ) : (
                  <TableContainer>
                    <Table>
                      <THead>
                        <TR>
                          <TH>Account Number</TH>
                          <TH>Name</TH>
                          <TH>Starlink Vessels</TH>
                          <TH>Plans</TH>
                          <TH>Bills</TH>
                          <TH>Status</TH>
                          <TH className="text-right">Actions</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {accounts.map((a) => (
                          <TR key={a.id}>
                            <TD className="font-mono font-medium text-text-primary">{a.accountNumber}</TD>
                            <TD>{displayOrDash(a.name)}</TD>
                            <TD>
                              {a.starlinkVesselIds.length === 0 ? (
                                <span className="text-xs text-text-muted">None linked</span>
                              ) : (
                                <span className="flex items-center gap-1.5 text-xs">
                                  <Satellite className="size-3.5 text-accent-green" />
                                  {a.starlinkVesselIds.length} vessel{a.starlinkVesselIds.length === 1 ? "" : "s"}
                                </span>
                              )}
                            </TD>
                            <TD>
                              {accountPlanNames(a).length > 0 ? (
                                <div className="flex flex-wrap gap-1">
                                  {accountPlanNames(a).map((name) => (
                                    <Badge key={name} tone="blue">
                                      {name}
                                    </Badge>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-text-muted">--</span>
                              )}
                            </TD>
                            <TD>{a.invoiceCount}</TD>
                            <TD>
                              <Badge tone={ACCOUNT_TONE[a.status]}>{a.status}</Badge>
                            </TD>
                            <TD className="text-right">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  onClick={() => setEditingAccount(a)}
                                  className="rounded-lg p-1.5 text-text-muted hover:bg-surface-raised hover:text-accent-blue"
                                  aria-label={`Edit account ${a.accountNumber}`}
                                >
                                  <Pencil className="size-4" />
                                </button>
                                {canDelete && (
                                  <button
                                    onClick={() => runAction(`delete-account-${a.id}`, () => deleteCustomerAccountAction(a.id))}
                                    disabled={pendingAction === `delete-account-${a.id}`}
                                    className="rounded-lg p-1.5 text-text-muted hover:bg-red/10 hover:text-red disabled:opacity-50"
                                    aria-label={`Delete account ${a.accountNumber}`}
                                  >
                                    <Trash2 className="size-4" />
                                  </button>
                                )}
                              </div>
                            </TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </TableContainer>
                )}
              </div>
            ),
          },
          {
            key: "users",
            label: `Portal Users (${portalUsers.length})`,
            content: (
              <div className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-text-muted">
                    Logins for this customer&apos;s staff. Each user only sees the accounts assigned to them.
                  </p>
                  <Button size="sm" onClick={() => setEditingUser("new")} disabled={customer.status === "SUSPENDED"}>
                    <UserPlus className="size-4" />
                    Invite User
                  </Button>
                </div>
                <TableContainer>
                  <Table>
                    <THead>
                      <TR>
                        <TH>User</TH>
                        <TH>Account Access</TH>
                        <TH>Status</TH>
                        <TH>Last Sign-in</TH>
                        <TH className="text-right">Actions</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {portalUsers.map((u) => {
                        const invitationExpired = u.invitationExpired;
                        return (
                          <TR key={u.id}>
                            <TD>
                              <p className="font-medium text-text-primary">
                                {u.name} {u.isPrimary && <span className="ml-1 text-xs font-normal text-accent-green">Primary</span>}
                              </p>
                              <p className="text-xs text-text-muted">{u.email}</p>
                            </TD>
                            <TD className="text-xs">
                              {u.accountAccessAll
                                ? "All accounts"
                                : u.accountAccess.map((id) => accountNumberById.get(id) ?? "?").join(", ") || "None"}
                            </TD>
                            <TD>
                              <Badge tone={u.status === "ACTIVE" ? "green" : u.status === "SUSPENDED" ? "amber" : invitationExpired ? "red" : "blue"}>
                                {u.status === "INVITED" ? (invitationExpired ? "Invite expired" : "Invited") : u.status === "ACTIVE" ? "Active" : "Suspended"}
                              </Badge>
                            </TD>
                            <TD className="text-xs text-text-muted">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "Never"}</TD>
                            <TD>
                              <div className="flex flex-wrap items-center justify-end gap-1">
                                {u.status !== "SUSPENDED" && customer.status !== "SUSPENDED" && (
                                  <button
                                    onClick={() => handlePreview(u.isPrimary ? undefined : u.id)}
                                    disabled={isPreviewPending}
                                    className="rounded-lg p-1.5 text-text-muted hover:bg-surface-raised hover:text-accent-blue disabled:opacity-50"
                                    aria-label={`Preview the portal as ${u.name}`}
                                    title="Preview portal as this user (read-only)"
                                  >
                                    <MonitorPlay className="size-4" />
                                  </button>
                                )}
                                <button
                                  onClick={() => setEditingUser(u)}
                                  className="rounded-lg p-1.5 text-text-muted hover:bg-surface-raised hover:text-accent-blue"
                                  aria-label={`Edit account access for ${u.name}`}
                                  title="Account access"
                                >
                                  <KeyRound className="size-4" />
                                </button>
                                {(u.status === "INVITED" || u.mustChangePassword) && (
                                  <button
                                    onClick={() => runAction(`reinvite-${u.id}`, () => reinvitePortalUserAction(u.id))}
                                    disabled={pendingAction === `reinvite-${u.id}`}
                                    className="rounded-lg p-1.5 text-text-muted hover:bg-surface-raised hover:text-accent-green disabled:opacity-50"
                                    aria-label={`Re-send invitation to ${u.name}`}
                                    title="Re-send invitation"
                                  >
                                    <Mail className="size-4" />
                                  </button>
                                )}
                                {!u.isPrimary && (
                                  <button
                                    onClick={() =>
                                      runAction(`suspend-${u.id}`, () => setPortalUserSuspendedAction(u.id, u.status !== "SUSPENDED"))
                                    }
                                    disabled={pendingAction === `suspend-${u.id}`}
                                    className="rounded-lg p-1.5 text-text-muted hover:bg-surface-raised hover:text-amber disabled:opacity-50"
                                    aria-label={u.status === "SUSPENDED" ? `Reactivate ${u.name}` : `Suspend ${u.name}`}
                                    title={u.status === "SUSPENDED" ? "Reactivate" : "Suspend"}
                                  >
                                    {u.status === "SUSPENDED" ? <CheckCircle2 className="size-4" /> : <Ban className="size-4" />}
                                  </button>
                                )}
                                {!u.isPrimary && canDelete && (
                                  <button
                                    onClick={() => runAction(`delete-user-${u.id}`, () => deletePortalUserAction(u.id))}
                                    disabled={pendingAction === `delete-user-${u.id}`}
                                    className="rounded-lg p-1.5 text-text-muted hover:bg-red/10 hover:text-red disabled:opacity-50"
                                    aria-label={`Delete ${u.name}`}
                                    title="Delete user"
                                  >
                                    <Trash2 className="size-4" />
                                  </button>
                                )}
                              </div>
                            </TD>
                          </TR>
                        );
                      })}
                    </TBody>
                  </Table>
                </TableContainer>
                <p className="text-xs text-text-muted">
                  The primary login is suspended or deleted together with the customer (Actions tab).
                </p>
              </div>
            ),
          },
          {
            key: "vessels",
            label: `Vessels & Plans (${vessels.length})`,
            content: (
              <div className="space-y-6">
                <div className="space-y-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-sm text-text-muted">
                      Each vessel has its own Service Plan and is billed on its own usage. Link vessels to an account on the
                      Accounts tab.
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={vessels.length === 0}
                      loading={pendingAction === "sync-usage"}
                      onClick={() => runAction("sync-usage", () => syncCustomerUsageAction(customer.id))}
                    >
                      <RefreshCw className="size-4" />
                      Update usage from Starlink
                    </Button>
                  </div>
                  {vessels.length === 0 ? (
                    <EmptyState
                      icon={Satellite}
                      title="No vessels linked"
                      description="Edit a Customer Account to link its Starlink vessels and choose a plan for each."
                    />
                  ) : (
                    <TableContainer>
                      <Table>
                        <THead>
                          <TR>
                            <TH>Vessel</TH>
                            <TH>Account</TH>
                            <TH>Plan</TH>
                            <TH>Price</TH>
                            <TH>Used This Month</TH>
                            <TH>Allowance</TH>
                            <TH>Static IP</TH>
                            <TH className="text-right">Actions</TH>
                          </TR>
                        </THead>
                        <TBody>
                          {vessels.map((v) => (
                            <TR key={v.vesselId}>
                              <TD>
                                <p className="font-medium text-text-primary">{v.vesselName || "Unnamed vessel"}</p>
                                <p className="font-mono text-xs text-text-muted">{v.vesselId}</p>
                              </TD>
                              <TD className="font-mono text-xs">{v.accountNumber}</TD>
                              <TD>
                                {v.planName ? <Badge tone="blue">{v.planName}</Badge> : <Badge tone="amber">No plan</Badge>}
                              </TD>
                              <TD>{v.planName ? `${formatCurrency(v.monthlyPrice, v.currency)}/mo` : "--"}</TD>
                              <TD
                                className={
                                  v.usedGB !== null && v.dataAllowanceGB !== null && v.usedGB > v.dataAllowanceGB ? "text-red" : ""
                                }
                              >
                                {v.usedGB === null ? "No data yet" : `${v.usedGB.toFixed(2)} GB`}
                              </TD>
                              <TD>{!v.planName ? "--" : v.dataAllowanceGB === null ? "Unlimited" : `${v.dataAllowanceGB} GB`}</TD>
                              <TD className="font-mono text-xs">{displayOrDash(v.staticIp)}</TD>
                              <TD className="text-right">
                                <Button size="sm" variant="outline" onClick={() => setEditingVessel(v)}>
                                  {v.planName ? "Change plan" : "Assign plan"}
                                </Button>
                              </TD>
                            </TR>
                          ))}
                          <TR>
                            <TD className="font-semibold text-text-primary">Customer total</TD>
                            <TD />
                            <TD />
                            <TD />
                            <TD className="font-semibold">{(customer.usage?.volumeDataGB ?? 0).toFixed(2)} GB</TD>
                            <TD />
                            <TD />
                            <TD />
                          </TR>
                        </TBody>
                      </Table>
                    </TableContainer>
                  )}
                </div>

                {customer.subscriptions.length > 0 && (
                  <div className="space-y-3">
                    <p className="text-sm font-semibold text-text-primary">Plan history</p>
                    <TableContainer>
                      <Table>
                        <THead>
                          <TR>
                            <TH>Vessel</TH>
                            <TH>Account</TH>
                            <TH>Plan</TH>
                            <TH>Provider</TH>
                            <TH>Price</TH>
                            <TH>Static IP</TH>
                            <TH>Start</TH>
                            <TH>End</TH>
                            <TH>Status</TH>
                          </TR>
                        </THead>
                        <TBody>
                          {customer.subscriptions.map((s) => (
                            <TR key={s.id}>
                              <TD>{s.vesselName || s.vesselId || <span className="text-text-muted">Whole account</span>}</TD>
                              <TD className="font-mono text-xs">{displayOrDash(s.accountNumber)}</TD>
                              <TD className="font-medium text-text-primary">{s.planName}</TD>
                              <TD>{s.planProvider}</TD>
                              <TD>{formatCurrency(s.monthlyPrice, s.currency)}/mo</TD>
                              <TD className="font-mono text-xs">{displayOrDash(s.staticIp)}</TD>
                              <TD>{formatDate(s.startDate)}</TD>
                              <TD>{s.endDate ? formatDate(s.endDate) : "--"}</TD>
                              <TD>
                                <Badge tone={s.status === "ACTIVE" ? "green" : s.status === "PAUSED" ? "amber" : "neutral"}>
                                  {s.status}
                                </Badge>
                              </TD>
                            </TR>
                          ))}
                        </TBody>
                      </Table>
                    </TableContainer>
                  </div>
                )}
              </div>
            ),
          },
          {
            key: "usage",
            label: "Usage History",
            content:
              usageHistory.length === 0 ? (
                <EmptyState
                  icon={Radio}
                  title="No usage history"
                  description="Usage will appear here after a Starlink update, a CDR upload or manual entry."
                  action={
                    accounts.length > 0 ? (
                      <Button size="sm" variant="outline" onClick={() => setEditingUsage("new")}>
                        <Plus className="size-4" />
                        Add manual usage
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="space-y-3">
                <div className="flex justify-end">
                  <Button size="sm" variant="outline" onClick={() => setEditingUsage("new")} disabled={accounts.length === 0}>
                    <Plus className="size-4" />
                    Add manual usage
                  </Button>
                </div>
                <p className="text-sm font-semibold text-text-primary">Customer total, all vessels</p>
                <TableContainer>
                  <Table>
                    <THead>
                      <TR>
                        <TH>Period</TH>
                        <TH>Data Used</TH>
                        <TH>Voice Min</TH>
                        <TH>SMS</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {usageTotals.map((t) => (
                        <TR key={t.periodMonth}>
                          <TD className="font-medium text-text-primary">{formatPeriodMonth(t.periodMonth)}</TD>
                          <TD>{t.dataGB.toFixed(2)} GB</TD>
                          <TD>{t.voiceMin}</TD>
                          <TD>{t.sms}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </TableContainer>
                <p className="pt-3 text-sm font-semibold text-text-primary">By vessel</p>
                <TableContainer>
                  <Table>
                    <THead>
                      <TR>
                        <TH>Vessel</TH>
                        <TH>Account</TH>
                        <TH>Period</TH>
                        <TH>Data Used</TH>
                        <TH>In Bundle</TH>
                        <TH>Voice Min</TH>
                        <TH>SMS</TH>
                        <TH>Source</TH>
                        <TH className="text-right">Actions</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {usageHistory.map((u) => (
                        <TR key={`${u.accountId}-${u.vesselId}-${u.periodMonth}`}>
                          <TD>
                            {u.vesselName || u.vesselId || (
                              <span className="text-text-muted" title="CDR usage that isn't tied to one vessel. It is compared with the vessels' total, not added to it.">
                                Whole account
                              </span>
                            )}
                          </TD>
                          <TD className="font-mono text-xs">{displayOrDash(u.accountNumber)}</TD>
                          <TD className="font-medium text-text-primary">{formatPeriodMonth(u.periodMonth)}</TD>
                          <TD>{u.volumeDataGB.toFixed(2)} GB</TD>
                          <TD>{u.volumeInBundleGB.toFixed(2)} GB</TD>
                          <TD>{u.volumeMin}</TD>
                          <TD>{u.volumeMsg}</TD>
                          <TD>
                            <Badge tone={u.source === "CDR" ? "blue" : u.source === "MANUAL" ? "amber" : u.source === "SLASH" ? "neutral" : "green"}>
                              {u.source === "SLASH" ? "STARLINK" : u.source}
                            </Badge>
                          </TD>
                          <TD className="text-right">
                            <button
                              onClick={() => setEditingUsage(u)}
                              className="rounded-lg p-1.5 text-text-muted hover:bg-surface-raised hover:text-accent-blue"
                              aria-label="Edit usage"
                            >
                              <Pencil className="size-4" />
                            </button>
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </TableContainer>
                </div>
              ),
          },
          {
            key: "invoices",
            label: "Invoices",
            content:
              invoices.length === 0 ? (
                <EmptyState title="No invoices yet" description="Invoices generated for this customer will appear here." />
              ) : (
                <TableContainer>
                  <Table>
                    <THead>
                      <TR>
                        <TH>Invoice #</TH>
                        <TH>Account</TH>
                        <TH>Period</TH>
                        <TH>Issue Date</TH>
                        <TH>Due Date</TH>
                        <TH>Total</TH>
                        <TH>Status</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {invoices.map((inv) => (
                        <TR key={inv.id}>
                          <TD className="font-medium text-text-primary">
                            <Link href={`/admin/billing/${inv.id}`} className="text-accent-blue hover:underline">
                              {inv.invoiceNumber}
                            </Link>
                          </TD>
                          <TD className="font-mono text-xs">{displayOrDash(inv.accountNumber)}</TD>
                          <TD>{formatPeriodMonth(inv.periodMonth)}</TD>
                          <TD>{formatDate(inv.issueDate)}</TD>
                          <TD>{formatDate(inv.dueDate)}</TD>
                          <TD>{formatCurrency(inv.total, inv.currency)}</TD>
                          <TD>
                            <Badge
                              tone={
                                inv.status === "PAID"
                                  ? "green"
                                  : inv.status === "OVERDUE"
                                    ? "red"
                                    : inv.status === "DUE" || inv.status === "SENT"
                                      ? "amber"
                                      : "neutral"
                              }
                            >
                              {inv.status}
                            </Badge>
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </TableContainer>
              ),
          },
          {
            key: "cdr",
            label: "Raw CDR Records",
            content:
              cdrRecords.length === 0 ? (
                <EmptyState
                  title="No CDR records"
                  description="Raw daily CDR rows for this customer will appear here after a CDR file is uploaded and matched."
                />
              ) : (
                <TableContainer>
                  <Table>
                    <THead>
                      <TR>
                        <TH>Date</TH>
                        <TH>Account</TH>
                        <TH>Product</TH>
                        <TH>CDR ID</TH>
                        <TH>Period</TH>
                        <TH>Card Name</TH>
                        <TH>Service</TH>
                        <TH>Data Volume</TH>
                        <TH>Total Volume</TH>
                        <TH>Price</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {cdrRecords.map((r) => (
                        <TR key={r.id}>
                          <TD>{r.startCdr ? formatDate(r.startCdr) : "--"}</TD>
                          <TD className="font-mono text-xs">{displayOrDash(r.accountNumber)}</TD>
                          <TD className="font-mono text-xs">{displayOrDash(r.productCode)}</TD>
                          <TD className="font-mono text-xs">{r.cdrId.startsWith("row:") ? "--" : r.cdrId}</TD>
                          <TD>{formatPeriodMonth(r.period)}</TD>
                          <TD>{displayOrDash(r.cardName)}</TD>
                          <TD>{displayOrDash(r.service)}</TD>
                          <TD>{r.volumeDataGB.toFixed(2)} GB</TD>
                          <TD>{r.volumeTotalGB.toFixed(2)} GB</TD>
                          <TD>{formatCurrency(r.priceTotal, r.currency)}</TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </TableContainer>
              ),
          },
          {
            key: "activity",
            label: "Activity Log",
            content:
              activity.length === 0 ? (
                <EmptyState title="No activity yet" />
              ) : (
                <div className="space-y-2">
                  {activity.map((a) => (
                    <div
                      key={a.id}
                      className="flex items-start justify-between gap-4 rounded-xl border border-line bg-surface p-3.5 text-sm"
                    >
                      <div>
                        <p className="font-medium text-text-primary">
                          {a.action === "FEATURE_TRACKING_CHANGED" && typeof a.meta.trackingEnabled === "boolean"
                            ? `GPS Vessel Tracking turned ${a.meta.trackingEnabled ? "ON" : "OFF"}`
                            : a.action.replace(/_/g, " ")}
                        </p>
                        <p className="text-xs text-text-muted">by {a.actorName}</p>
                      </div>
                      <span className="whitespace-nowrap text-xs text-text-muted">{formatDateTime(a.createdAt)}</span>
                    </div>
                  ))}
                </div>
              ),
          },
          {
            key: "settings-actions",
            label: "Settings & Actions",
            content: (
              <div className="max-w-xl space-y-6">
                <Card>
                  <CardContent className="pt-5 space-y-4">
                    <p className="text-xs font-bold uppercase tracking-wider text-accent-green">
                      Customer Portal Features
                    </p>
                    <div className="flex items-center justify-between rounded-xl border border-line bg-surface-raised p-4">
                      <div className="space-y-0.5 pr-4">
                        <p className="text-sm font-semibold text-text-primary">GPS Vessel Tracking</p>
                        <p className="text-xs text-text-muted">
                          Allow or block this customer from viewing the Tracking menu and live map in their customer portal.
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className={`text-xs font-semibold ${trackingEnabled ? "text-accent-green" : "text-text-muted"}`}>
                          {trackingEnabled ? "ENABLED" : "DISABLED"}
                        </span>
                        <Switch
                          checked={trackingEnabled}
                          disabled={pendingAction === "toggle-tracking"}
                          onChange={handleToggleTracking}
                        />
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardContent className="pt-5 space-y-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-accent-green">
                      Account Actions
                    </p>
                    <ActionButton
                      icon={LifeBuoy}
                      label="Open Support Ticket for Customer"
                      onClick={() => setNewTicketOpen(true)}
                    />
                    {(customer.status === "INVITED" || customer.mustChangePassword) && (
                      <ActionButton
                        icon={Mail}
                        label="Re-send Invitation (new temporary password)"
                        pending={pendingAction === "resend"}
                        onClick={() => runAction("resend", () => resendInviteAction(customer.id))}
                      />
                    )}
                    {customer.status !== "SUSPENDED" ? (
                      <ActionButton
                        icon={Ban}
                        label="Suspend Customer"
                        pending={pendingAction === "suspend"}
                        onClick={() => runAction("suspend", () => suspendCustomerAction(customer.id))}
                      />
                    ) : (
                      <ActionButton
                        icon={CheckCircle2}
                        label="Reactivate Customer"
                        pending={pendingAction === "reactivate"}
                        onClick={() => runAction("reactivate", () => reactivateCustomerAction(customer.id))}
                      />
                    )}
                    {canDelete && (
                      <ActionButton
                        icon={Trash2}
                        label="Delete Customer"
                        tone="red"
                        pending={pendingAction === "delete"}
                        onClick={() => setDeleteOpen(true)}
                      />
                    )}
                  </CardContent>
                </Card>
              </div>
            ),
          },
        ]}
      />

      {editOpen && (
        <CustomerFormModal customer={customer} onClose={() => {
          setEditOpen(false);
          router.refresh();
        }} />
      )}
      {editingUsage && (
        <UsageHistoryEditModal
          customerId={customer.id}
          accounts={accounts}
          usage={editingUsage === "new" ? null : editingUsage}
          onClose={() => {
            setEditingUsage(null);
            router.refresh();
          }}
        />
      )}
      {editingAccount && (
        <CustomerAccountFormModal
          customerId={customer.id}
          account={editingAccount === "new" ? null : editingAccount}
          plans={plans}
          onClose={() => {
            setEditingAccount(null);
            router.refresh();
          }}
        />
      )}
      {editingVessel && (
        <VesselPlanModal
          key={editingVessel.vesselId}
          vessel={editingVessel}
          plans={plans}
          onClose={() => {
            setEditingVessel(null);
            router.refresh();
          }}
        />
      )}
      {editingUser && (
        <PortalUserModal
          profileId={customer.id}
          accounts={accounts}
          user={editingUser === "new" ? null : editingUser}
          onClose={() => {
            setEditingUser(null);
            router.refresh();
          }}
        />
      )}

      {newTicketOpen && (
        <AdminNewTicketModal
          customer={{
            id: customer.id,
            name: customer.company || customer.name,
            code: customer.accountNumbers[0] ?? customer.customerId ?? "",
          }}
          onClose={() => {
            setNewTicketOpen(false);
            router.refresh();
          }}
        />
      )}

      <DeleteConfirmModal
        open={deleteOpen}
        title={`Delete ${customer.name}?`}
        description="The customer, its portal users and its Customer Accounts will be permanently deleted. Customers with invoices can't be deleted — suspend them instead."
        loading={pendingAction === "delete"}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={handleDelete}
      />
    </div>
  );
}

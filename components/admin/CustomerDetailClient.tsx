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
  Wifi,
  Radio,
  Plus,
  Building2,
  UserPlus,
  KeyRound,
  Satellite,
  LifeBuoy,
  MonitorPlay,
} from "lucide-react";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/Card";
import { Badge, StatusBadge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Tabs } from "@/components/ui/Tabs";
import { TableContainer, Table, THead, TBody, TR, TH, TD } from "@/components/ui/Table";
import { EmptyState } from "@/components/ui/EmptyState";
import { CustomerFormModal } from "@/components/admin/CustomerFormModal";
import { UsageHistoryEditModal } from "@/components/admin/UsageHistoryEditModal";
import { CustomerAccountFormModal } from "@/components/admin/CustomerAccountFormModal";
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
import { deleteCustomerAccountAction } from "@/lib/actions/accounts";
import { startPortalPreviewAction } from "@/lib/actions/portalPreview";
import {
  deletePortalUserAction,
  reinvitePortalUserAction,
  setPortalUserSuspendedAction,
} from "@/lib/actions/portalUsers";
import { displayOrDash, formatCurrency, formatDate, formatDateTime, formatPeriodMonth } from "@/lib/utils/format";
import type {
  ActivityLogRow,
  CdrRecordRow,
  CustomerAccountRow,
  CustomerDetail,
  InvoiceRow,
  PlanOption,
  PortalUserRow,
  UsageHistoryRow,
} from "@/lib/types/admin";
import type { TicketRow } from "@/lib/types/support";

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

/** First 8 and last 4 characters of a vessel UUID; hover shows the full id. */
function shortVesselId(id: string): string {
  return id.length > 13 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

/**
 * Lines for the Kit Number column. When kits could be matched to vessels, line i holds the kits on
 * vessel i (null = none), so both columns read across; unmatched kits follow. Otherwise a plain list.
 */
function kitLines(a: CustomerAccountRow): (string | null)[] {
  const paired = a.linkedVessels.some((v) => v.kits.length > 0);
  return paired ? [...a.linkedVessels.map((v) => v.kits.join(", ") || null), ...a.otherKits] : a.iccids;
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
  invoices,
  cdrRecords,
  activity,
  tickets,
  plans,
  canDelete,
}: {
  customer: CustomerDetail;
  accounts: CustomerAccountRow[];
  portalUsers: PortalUserRow[];
  usageHistory: UsageHistoryRow[];
  invoices: InvoiceRow[];
  cdrRecords: CdrRecordRow[];
  activity: ActivityLogRow[];
  tickets: TicketRow[];
  plans: PlanOption[];
  canDelete: boolean;
}) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [editingUsage, setEditingUsage] = useState<UsageHistoryRow | "new" | null>(null);
  const [editingAccount, setEditingAccount] = useState<CustomerAccountRow | "new" | null>(null);
  const [editingUser, setEditingUser] = useState<PortalUserRow | "new" | null>(null);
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
                        Usage This Period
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
                    Each account number is a Customer Code used to allocate CDR records. Devices, plans, usage and bills
                    are kept per account.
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
                          <TH>Vessels Name</TH>
                          <TH>Kit Number</TH>
                          <TH>Plan</TH>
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
                            {/* Vessels and kits are top-aligned with matching line heights so each kit
                                sits on the same line as its vessel. */}
                            <TD className="align-top">
                              {a.linkedVessels.length === 0 ? (
                                <span className="text-xs text-text-muted">None linked</span>
                              ) : (
                                <div className="min-w-[160px] max-w-[260px]">
                                  <p className="mb-1 flex h-5 items-center gap-1.5 text-xs text-text-muted">
                                    <Satellite className="size-3.5 text-accent-green" />
                                    {a.linkedVessels.length} vessel{a.linkedVessels.length === 1 ? "" : "s"}
                                  </p>
                                  <ul className="text-xs leading-5">
                                    {a.linkedVessels.map((v) => (
                                      <li key={v.vesselId} title={v.vesselId} className="truncate">
                                        {v.name ?? (
                                          <span className="font-mono text-text-muted">{shortVesselId(v.vesselId)}</span>
                                        )}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </TD>
                            <TD className="align-top">
                              {a.iccids.length === 0 ? (
                                <span className="text-xs text-text-muted">--</span>
                              ) : (
                                <div>
                                  <p className="mb-1 flex h-5 items-center text-xs text-text-muted">
                                    {a.iccids.length} kit{a.iccids.length === 1 ? "" : "s"}
                                  </p>
                                  <ul className="font-mono text-xs leading-5 text-text-secondary">
                                    {kitLines(a).map((line, i) => (
                                      <li key={i}>{line ?? <span className="text-text-muted">--</span>}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </TD>
                            <TD className="align-top">
                              {a.plans.length === 0 ? (
                                <span className="text-text-muted">--</span>
                              ) : (
                                <div className="flex max-w-[220px] flex-col items-start gap-1">
                                  {a.plans.map((p) => (
                                    <Badge
                                      key={p.subscriptionId}
                                      tone="blue"
                                      title={p.kits.length > 0 ? `Covers ${p.kits.join(", ")}` : "Covers every kit on the account"}
                                    >
                                      {p.planName}
                                      {p.kits.length > 0 && (
                                        <span className="ml-1 opacity-70">
                                          · {p.kits.length} kit{p.kits.length === 1 ? "" : "s"}
                                        </span>
                                      )}
                                    </Badge>
                                  ))}
                                  {a.plans.length > 1 && (
                                    <span className="text-[11px] text-text-muted">
                                      {a.plans.length} plans
                                      {a.plans.every((p) => p.currency === a.plans[0].currency) &&
                                        ` · ${formatCurrency(
                                          a.plans.reduce((sum, p) => sum + Math.round(p.monthlyPrice * 100), 0) / 100,
                                          a.plans[0].currency
                                        )}/mo`}
                                    </span>
                                  )}
                                </div>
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
            key: "subscriptions",
            label: "Subscriptions & Plans",
            content:
              customer.subscriptions.length === 0 ? (
                <EmptyState icon={Wifi} title="No subscriptions" description="This customer has no plan assigned yet." />
              ) : (
                <TableContainer>
                  <Table>
                    <THead>
                      <TR>
                        <TH>Account</TH>
                        <TH>Plan</TH>
                        <TH>Provider</TH>
                        <TH>Price</TH>
                        <TH>Static IP</TH>
                        <TH>Covers</TH>
                        <TH>Start</TH>
                        <TH>End</TH>
                        <TH>Status</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {/* Active plans first, then ended ones; newest first within each. */}
                      {[...customer.subscriptions]
                        .sort((x, y) => Number(y.status === "ACTIVE") - Number(x.status === "ACTIVE"))
                        .map((s) => (
                        <TR key={s.id}>
                          <TD className="font-mono text-xs">{displayOrDash(s.accountNumber)}</TD>
                          <TD className="font-medium text-text-primary">{s.planName}</TD>
                          <TD>{s.planProvider}</TD>
                          <TD>{formatCurrency(s.monthlyPrice, s.currency)}/mo</TD>
                          <TD className="font-mono text-xs">{displayOrDash(s.staticIp)}</TD>
                          <TD className="max-w-xs whitespace-normal text-xs">
                            {s.terminalIds.length === 0 ? (
                              <span className="text-text-muted">All kits</span>
                            ) : (
                              <span className="font-mono">{s.terminalIds.join(", ")}</span>
                            )}
                          </TD>
                          <TD>{formatDate(s.startDate)}</TD>
                          <TD>{s.endDate ? formatDate(s.endDate) : <span className="text-text-muted">--</span>}</TD>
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
                  description="Usage will appear here after a CDR upload or manual entry."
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
                <TableContainer>
                  <Table>
                    <THead>
                      <TR>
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
                        <TR key={`${u.accountId}-${u.periodMonth}`}>
                          <TD className="font-mono text-xs">{displayOrDash(u.accountNumber)}</TD>
                          <TD className="font-medium text-text-primary">{formatPeriodMonth(u.periodMonth)}</TD>
                          <TD>{u.volumeDataGB.toFixed(2)} GB</TD>
                          <TD>{u.volumeInBundleGB.toFixed(2)} GB</TD>
                          <TD>{u.volumeMin}</TD>
                          <TD>{u.volumeMsg}</TD>
                          <TD>
                            <Badge tone={u.source === "CDR" ? "blue" : u.source === "MANUAL" ? "amber" : "green"}>
                              {u.source}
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
            key: "support",
            label: `Support (${tickets.length})`,
            content: (
              <div className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-sm text-text-muted">
                    Tickets opened by this customer or by your team on their behalf. Every portal user of this
                    customer can see and reply to them.
                  </p>
                  <Button size="sm" onClick={() => setNewTicketOpen(true)}>
                    <Plus className="size-4" />
                    New Ticket
                  </Button>
                </div>
                {tickets.length === 0 ? (
                  <EmptyState icon={LifeBuoy} title="No support tickets" />
                ) : (
                  <TableContainer>
                    <Table>
                      <THead>
                        <TR>
                          <TH>Ticket ID</TH>
                          <TH>Subject</TH>
                          <TH>Opened By</TH>
                          <TH>Status</TH>
                          <TH>Assigned To</TH>
                          <TH>Updated</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {tickets.map((t) => (
                          <TR key={t.id}>
                            <TD className="font-mono text-xs">
                              <Link href={`/admin/support/${t.id}`} className="font-medium text-accent-blue hover:underline">
                                #{t.ticketNumber}
                              </Link>
                            </TD>
                            <TD className="max-w-xs text-text-primary">
                              <span className="block max-w-xs truncate" title={t.subject}>
                                {t.subject}
                              </span>
                            </TD>
                            <TD>
                              <Badge tone={t.openedByAdmin ? "blue" : "neutral"}>
                                {t.openedByAdmin ? "Support Team" : "Customer"}
                              </Badge>
                            </TD>
                            <TD>
                              <StatusBadge status={t.status} />
                            </TD>
                            <TD>{displayOrDash(t.assignedToName)}</TD>
                            <TD className="whitespace-nowrap text-xs text-text-muted">{formatDateTime(t.updatedAt)}</TD>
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
                            : (a.action === "USAGE_ALERT_SENT" || a.action === "USAGE_ALERT_FAILED") &&
                                typeof a.meta.threshold === "number"
                              ? `${a.meta.threshold}% data usage notice ${a.action === "USAGE_ALERT_SENT" ? "emailed" : "failed to send"}` +
                                (a.meta.accountNumber ? ` · Account ${String(a.meta.accountNumber)}` : "")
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

      {newTicketOpen && (
        <AdminNewTicketModal
          customer={{ id: customer.id, name: customer.company || customer.name, code: customer.customerId ?? "" }}
          onClose={() => setNewTicketOpen(false)}
        />
      )}
      {editOpen && (
        <CustomerFormModal customer={customer} plans={plans} onClose={() => {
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

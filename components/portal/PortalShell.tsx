"use client";

import { useTransition, type ReactNode } from "react";
import Link from "next/link";
import { LayoutDashboard, Receipt, Wifi, BarChart3, Satellite, LifeBuoy, User, MapPin, AlertTriangle, FileDown, Eye, LogOut } from "lucide-react";
import { AppShell, type NavItem } from "@/components/ui/AppShell";
import { Avatar } from "@/components/ui/Avatar";
import { AccountSelector } from "@/components/portal/AccountSelector";
import { PortalAlertBell } from "@/components/portal/PortalAlertBell";
import { usePortalNotifications } from "@/lib/hooks/useCustomerSupportNotifications";
import { logoutAction } from "@/lib/auth/actions";
import { exitPortalPreviewAction } from "@/lib/actions/portalPreview";
import { PortalPreviewProvider } from "@/components/portal/PortalPreviewContext";
import type { CurrentUser } from "@/lib/auth/dal";
import type { PortalAccountOption } from "@/lib/types/portal";
import type { CustomerSupportNotifications } from "@/lib/support/unread";

function buildNav(trackingEnabled: boolean, unreadSupportCount: number): NavItem[] {
  return [
    { label: "Overview", href: "/portal", icon: LayoutDashboard },
    { label: "My Bills", href: "/portal/bills", icon: Receipt },
    { label: "My Plans", href: "/portal/plans", icon: Wifi },
    { label: "Usage", href: "/portal/usage", icon: BarChart3 },
    { label: "My Devices", href: "/portal/devices", icon: Satellite },
    // Hidden when a Super Admin disables tracking; the page and its data
    // action are also blocked on the server.
    ...(trackingEnabled ? [{ label: "Tracking", href: "/portal/tracking", icon: MapPin }] : []),
    { label: "Alerts", href: "/portal/alerts", icon: AlertTriangle },
    { label: "Reports", href: "/portal/reports", icon: FileDown },
    {
      label: "Support",
      href: "/portal/support",
      icon: LifeBuoy,
      badge: unreadSupportCount > 0 ? unreadSupportCount : undefined,
    },
    { label: "Profile", href: "/portal/profile", icon: User },
  ];
}

/** Shown on every portal page while an admin previews it as this customer. */
function PreviewBanner({ user, companyLabel }: { user: CurrentUser; companyLabel: string }) {
  const [isExiting, startExit] = useTransition();
  if (!user.impersonation) return null;
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-amber/30 bg-[#2A2414] px-4 py-2.5 md:px-6"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber/15 text-amber">
          <Eye className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-text-primary">
            Previewing as {user.name || user.email}
            <span className="rounded-full border border-amber/40 bg-amber/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber">
              Read-only preview
            </span>
          </p>
          <p className="truncate text-xs text-text-muted">
            {companyLabel ? `${companyLabel} · ` : ""}
            {user.email}
            {user.impersonation.adminName ? ` · started by ${user.impersonation.adminName}` : ""}. Changes are disabled.
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={() => startExit(() => exitPortalPreviewAction())}
        disabled={isExiting}
        className="flex shrink-0 items-center gap-1.5 rounded-xl bg-amber px-3.5 py-2 text-xs font-semibold text-[#1a1405] transition-opacity hover:opacity-90 disabled:opacity-60"
      >
        <LogOut className="size-3.5" />
        {isExiting ? "Exiting…" : "Exit Preview"}
      </button>
    </div>
  );
}

export function PortalShell({
  user,
  companyLabel,
  accounts,
  selectedAccountId,
  trackingEnabled,
  supportNotifications,
  children,
}: {
  user: CurrentUser;
  companyLabel: string;
  accounts: PortalAccountOption[];
  selectedAccountId: string | null;
  trackingEnabled: boolean;
  supportNotifications: CustomerSupportNotifications;
  children: ReactNode;
}) {
  const [, startTransition] = useTransition();
  const previewing = Boolean(user.impersonation);
  const notifications = usePortalNotifications({
    support: supportNotifications,
    // Loaded by the hook after mount — see app/portal/layout.tsx.
    alerts: null,
  });

  return (
    <AppShell
      navItems={buildNav(trackingEnabled, notifications.support.unreadCount)}
      brandLabel="ATHENA"
      brandHref="/portal"
      logoSrc="/athena-logo.png"
      logoWidth={160}
      logoHeight={160}
      logoClassName="h-32 max-h-32 w-auto object-contain"
      // In preview, the sidebar's exit button ends the preview instead of signing out.
      onExit={() => startTransition(() => (previewing ? exitPortalPreviewAction() : logoutAction()))}
      exitLabel={previewing ? "Exit Preview" : undefined}
      banner={<PreviewBanner user={user} companyLabel={companyLabel} />}
      topbar={
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-xs font-medium uppercase tracking-widest text-text-muted">{companyLabel || "Customer Portal"}</p>
            <AccountSelector accounts={accounts} selectedId={selectedAccountId} />
          </div>
          <div className="flex items-center gap-3">
            <PortalAlertBell support={notifications.support} alerts={notifications.alerts} />
            <Link
              href="/portal/profile"
              className="flex items-center gap-2.5 rounded-lg p-1 transition-colors hover:bg-surface-raised"
              title="Profile & Settings"
            >
              <Avatar name={user.name} src={user.avatarUrl} size="sm" />
              <div className="hidden text-left sm:block">
                <p className="text-sm font-semibold leading-tight text-text-primary">{user.name}</p>
                <p className="text-xs leading-tight text-text-muted">{user.email}</p>
              </div>
            </Link>
          </div>
        </div>
      }
    >
      <PortalPreviewProvider readOnly={previewing}>{children}</PortalPreviewProvider>
    </AppShell>
  );
}

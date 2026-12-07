"use client";

import { createContext, useContext, type ReactNode } from "react";

// True while an admin is previewing the customer portal. Forms use it to
// disable their submit buttons; the server refuses the mutations regardless
// (lib/auth/previewRules.ts -> previewReadOnlyError).
const PortalPreviewContext = createContext(false);

export function PortalPreviewProvider({ readOnly, children }: { readOnly: boolean; children: ReactNode }) {
  return <PortalPreviewContext.Provider value={readOnly}>{children}</PortalPreviewContext.Provider>;
}

/** Whether the portal is in read-only preview mode. False outside the portal (e.g. admin pages). */
export function usePortalReadOnly(): boolean {
  return useContext(PortalPreviewContext);
}

export const PREVIEW_DISABLED_TITLE = "Not available in read-only preview";

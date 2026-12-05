"use client";

import { X } from "lucide-react";
import { Select } from "@/components/ui/Select";
import type { SelectableTerminalOption } from "@/lib/actions/terminals";

/** Splits a comma / semicolon / newline separated list into unique trimmed values. */
export function splitList(raw: string): string[] {
  return Array.from(new Set(raw.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean)));
}

/** Adds a value to a newline-separated list, keeping every existing entry. */
export function addToList(raw: string, value: string): string {
  const list = splitList(raw);
  if (value && !list.includes(value)) list.push(value);
  return list.join("\n");
}

/** Removes the given values from a newline-separated list. */
export function removeFromList(raw: string, values: string[]): string {
  return splitList(raw)
    .filter((v) => !values.includes(v))
    .join("\n");
}

/** The kit serial / ICCID a terminal contributes to an account's ICCID list. */
export function terminalKit(t: SelectableTerminalOption): string {
  return t.serialNumber || t.iccid;
}

const VESSEL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The terminal's Starlink vessel, or "" when it has none. Unassigned inventory comes back
 * under a placeholder id ("unassigned-inventory") that can't be linked to an account.
 */
export function terminalVessel(t: SelectableTerminalOption): string {
  return VESSEL_UUID.test(t.vesselId) ? t.vesselId : "";
}

/**
 * Kit serials / ICCIDs to strip when a vessel is removed: every terminal on that vessel
 * (one vessel can carry several terminals).
 */
export function kitsOnVessel(terminals: SelectableTerminalOption[], vesselId: string): string[] {
  const kits = terminals
    .filter((t) => terminalVessel(t) === vesselId)
    .flatMap((t) => [t.serialNumber, t.iccid])
    .filter(Boolean);
  return Array.from(new Set(kits));
}

/**
 * Pick terminals one at a time from the Starlink list; every linked vessel is listed below
 * with its terminals and a Remove button. Vessel IDs and kits typed or pasted into the
 * parent's fields show up here too.
 *
 * A terminal counts as linked when its kit serial is in the ICCID list (or, for a terminal
 * without a kit, when its vessel is linked), so several terminals on one vessel can each
 * be added.
 */
export function LinkedTerminalsPicker({
  terminals,
  loading,
  vesselIds,
  kits,
  onAdd,
  onRemove,
}: {
  terminals: SelectableTerminalOption[];
  loading: boolean;
  vesselIds: string[];
  kits: string[];
  onAdd: (terminal: SelectableTerminalOption) => void;
  onRemove: (vesselId: string) => void;
}) {
  const isLinked = (t: SelectableTerminalOption) => {
    const kit = terminalKit(t);
    return kit ? kits.includes(kit) || kits.includes(t.iccid) : vesselIds.includes(terminalVessel(t));
  };

  return (
    <div className="space-y-3">
      <Select
        value=""
        aria-label="Add a terminal"
        disabled={loading}
        onChange={(e) => {
          const term = terminals.find((t) => t.id === e.target.value);
          if (term) onAdd(term);
        }}
      >
        <option value="">{loading ? "-- Loading terminals from Starlink... --" : "-- Add a Terminal --"}</option>
        {terminals.map((t) => {
          const linked = isLinked(t);
          const hasVessel = Boolean(terminalVessel(t));
          return (
            <option key={t.id} value={t.id} disabled={linked || !hasVessel}>
              {t.displayName} — Kit: {t.serialNumber}
              {t.serviceLineNumber ? ` (${t.serviceLineNumber})` : ""} · {t.onlineStatus}
              {linked
                ? " [Linked]"
                : !hasVessel
                  ? " [No Starlink vessel]"
                  : t.assignedCustomerName
                    ? ` [Assigned: ${t.assignedCustomerName}]`
                    : " [Available]"}
            </option>
          );
        })}
      </Select>

      {vesselIds.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-text-muted">
            {vesselIds.length} vessel{vesselIds.length === 1 ? "" : "s"} linked
          </p>
          {vesselIds.map((vesselId) => {
            const onVessel = terminals.filter((t) => terminalVessel(t) === vesselId);
            // Show the terminals actually added; fall back to all of the vessel's terminals
            // for vessels whose kits weren't recorded.
            const added = onVessel.filter(isLinked);
            const shown = added.length > 0 ? added : onVessel;
            const title = shown.length > 0 ? shown.map((t) => t.displayName).join(", ") : "Vessel entered manually";
            return (
              <div
                key={vesselId}
                className="flex items-start justify-between gap-3 rounded-xl border border-accent-green/30 bg-accent-green/10 p-3 text-xs"
              >
                <div className="min-w-0 space-y-1">
                  {shown.length === 0 && <p className="font-semibold text-accent-green">{title}</p>}
                  {shown.map((t) => (
                    <div key={t.id} className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2 font-semibold text-accent-green">
                        <span>{t.displayName}</span>
                        <span className="font-mono text-[11px] uppercase">{t.onlineStatus}</span>
                      </div>
                      <p className="text-text-secondary">
                        Kit Serial: <strong className="font-mono text-text-primary">{t.serialNumber}</strong>
                        {t.serviceLineNumber ? (
                          <>
                            {" "}
                            · Line: <span className="font-mono text-text-primary">{t.serviceLineNumber}</span>
                          </>
                        ) : null}
                      </p>
                    </div>
                  ))}
                  <p className="break-all text-text-muted">
                    Vessel UUID: <span className="font-mono text-accent-blue">{vesselId}</span>
                  </p>
                  {shown.length === 0 && (
                    <p className="text-text-muted">
                      Not in the Starlink terminal list. If you remove it, also remove its kit from the ICCID field.
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => onRemove(vesselId)}
                  className="shrink-0 rounded-lg p-1.5 text-text-muted hover:bg-red/10 hover:text-red"
                  aria-label={`Remove ${title}`}
                  title="Remove vessel and its terminals"
                >
                  <X className="size-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

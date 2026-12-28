"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Loader2,
  RefreshCw,
  Search,
  Ship,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { VesselOption } from "@/lib/types/admin";

export type VesselSelectProps = {
  name?: string;
  value: string;
  /** Optional fallback display name when value isn't in the fetched list yet. */
  fallbackName?: string;
  onChange: (vesselId: string, vesselName: string) => void;
  vessels: VesselOption[];
  loading?: boolean;
  refreshing?: boolean;
  loadError?: string | null;
  onRefresh?: () => void;
  /** Account being edited so its own linked vessels aren't treated as taken. */
  excludeAccountId?: string;
  /** Vessel IDs already selected in other rows of the same form. */
  takenVesselIds?: string[];
  placeholder?: string;
};

function matchesSearch(v: VesselOption, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const haystacks = [
    v.name,
    v.vesselName,
    v.serviceLineNickname,
    v.vesselId,
    v.serviceLineNumber,
    v.vesselSerialNumber,
    v.assignedAccountNumber ?? "",
    v.assignedCustomerName ?? "",
    ...v.kitSerialNumbers,
  ];
  return haystacks.some((field) => field.toLowerCase().includes(q));
}

export function VesselSelect({
  name = "vesselId",
  value,
  fallbackName,
  onChange,
  vessels,
  loading = false,
  refreshing = false,
  loadError = null,
  onRefresh,
  excludeAccountId,
  takenVesselIds = [],
  placeholder = "Select a vessel...",
}: VesselSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [availableOnly, setAvailableOnly] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const listboxId = useId();

  const containerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const takenSet = useMemo(() => new Set(takenVesselIds.filter(Boolean)), [takenVesselIds]);

  const selectedVessel = useMemo(
    () => (value ? vessels.find((v) => v.vesselId === value) ?? null : null),
    [vessels, value]
  );

  const isVesselAssignedElsewhere = (v: VesselOption) =>
    Boolean(v.assignedAccountId && v.assignedAccountId !== excludeAccountId);

  const isVesselDisabled = (v: VesselOption) =>
    isVesselAssignedElsewhere(v) || (v.vesselId !== value && takenSet.has(v.vesselId));

  const counts = useMemo(() => {
    let available = 0;
    let assigned = 0;
    for (const v of vessels) {
      if (v.assignedAccountId && v.assignedAccountId !== excludeAccountId) assigned += 1;
      else available += 1;
    }
    return { total: vessels.length, available, assigned };
  }, [vessels, excludeAccountId]);

  const filteredVessels = useMemo(() => {
    return vessels.filter((v) => {
      if (availableOnly && v.assignedAccountId && v.assignedAccountId !== excludeAccountId) {
        return false;
      }
      return matchesSearch(v, query);
    });
  }, [vessels, query, availableOnly, excludeAccountId]);

  const trimmedQuery = query.trim();
  const showCustomOption =
    trimmedQuery.length > 0 && !vessels.some((v) => v.vesselId.toLowerCase() === trimmedQuery.toLowerCase());

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    function handlePointerDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [open]);

  // Capture-phase Escape so closing the dropdown does not close the parent Modal.
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        setOpen(false);
      }
    }
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [open]);

  // Focus search input and ensure the panel is visible inside the modal scroll container.
  useEffect(() => {
    if (!open) return;
    const raf = requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      panelRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);

  function selectOption(vesselId: string, vesselName: string) {
    onChange(vesselId, vesselName);
    setOpen(false);
    setQuery("");
    setHighlightedIndex(-1);
  }

  function handleSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = filteredVessels.findIndex((v, idx) => idx > highlightedIndex && !isVesselDisabled(v));
      if (next !== -1) setHighlightedIndex(next);
      else {
        const first = filteredVessels.findIndex((v) => !isVesselDisabled(v));
        setHighlightedIndex(first);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      for (let i = Math.min(highlightedIndex - 1, filteredVessels.length - 1); i >= 0; i -= 1) {
        if (!isVesselDisabled(filteredVessels[i])) {
          setHighlightedIndex(i);
          return;
        }
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target =
        highlightedIndex >= 0 && highlightedIndex < filteredVessels.length
          ? filteredVessels[highlightedIndex]
          : filteredVessels.find((v) => !isVesselDisabled(v));
      if (target && !isVesselDisabled(target)) {
        selectOption(target.vesselId, target.name);
      } else if (showCustomOption) {
        selectOption(trimmedQuery, trimmedQuery);
      }
    }
  }

  const displayName = selectedVessel?.name || fallbackName || value;

  return (
    <div ref={containerRef} className="w-full">
      <input type="hidden" name={name} value={value} />

      <div
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-haspopup="listbox"
        tabIndex={0}
        onClick={() => {
          setOpen((prev) => !prev);
          setHighlightedIndex(-1);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((prev) => !prev);
            setHighlightedIndex(-1);
          }
        }}
        className={cn(
          "flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-line bg-surface-raised px-3.5 py-2 text-left text-sm transition-colors",
          "hover:border-accent-blue/40 focus:outline-none focus:ring-2 focus:ring-accent-blue/40 focus:border-accent-blue/50",
          open && "border-accent-blue/50 ring-2 ring-accent-blue/40"
        )}
      >
        <div className="min-w-0 flex-1">
          {value ? (
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    selectedVessel
                      ? selectedVessel.serviceLineActive
                        ? "bg-accent-green"
                        : "bg-text-muted/60"
                      : "bg-accent-blue"
                  )}
                />
                <span className="truncate font-medium text-text-primary">{displayName}</span>
                {selectedVessel && (
                  <span
                    className={cn(
                      "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold",
                      selectedVessel.serviceLineActive
                        ? "bg-accent-green/15 text-accent-green"
                        : "bg-surface text-text-muted"
                    )}
                  >
                    {selectedVessel.serviceLineActive ? "Active" : "Inactive"}
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate font-mono text-[11px] text-text-muted">
                {value}
                {selectedVessel?.serviceLineNumber ? ` · ${selectedVessel.serviceLineNumber}` : ""}
              </p>
            </div>
          ) : loading && vessels.length === 0 ? (
            <span className="flex items-center gap-2 text-text-muted">
              <Loader2 className="size-3.5 animate-spin" />
              Loading vessels...
            </span>
          ) : (
            <span className="text-text-muted">{placeholder}</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {value ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onChange("", "");
              }}
              className="rounded-md p-1 text-text-muted transition-colors hover:bg-surface hover:text-text-primary"
              aria-label="Clear selected vessel"
              title="Clear vessel"
            >
              <X className="size-3.5" />
            </button>
          ) : (
            !loading &&
            vessels.length > 0 && (
              <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-[11px] text-text-muted">
                {vessels.length}
              </span>
            )
          )}
          <ChevronDown
            className={cn(
              "size-4 text-text-muted transition-transform duration-150",
              open && "rotate-180"
            )}
          />
        </div>
      </div>

      {open && (
        <div
          ref={panelRef}
          className="mt-1.5 overflow-hidden rounded-xl border border-line bg-surface shadow-xl shadow-black/40"
        >
          {/* Search bar */}
          <div className="flex items-center gap-2 border-b border-line bg-surface-raised/60 px-3 py-2">
            <Search className="size-4 shrink-0 text-text-muted" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHighlightedIndex(-1);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search by vessel name, ID, service line, serial..."
              className="w-full bg-transparent text-xs text-text-primary placeholder:text-text-muted focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setHighlightedIndex(-1);
                  searchInputRef.current?.focus();
                }}
                className="rounded p-1 text-text-muted hover:bg-surface hover:text-text-primary"
                aria-label="Clear search"
              >
                <X className="size-3.5" />
              </button>
            )}
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={loading || refreshing}
                className="rounded p-1 text-text-muted transition-colors hover:bg-surface hover:text-text-primary disabled:opacity-50"
                aria-label="Refresh vessel list"
                title="Refresh vessels from SLASH"
              >
                <RefreshCw className={cn("size-3.5", (loading || refreshing) && "animate-spin")} />
              </button>
            )}
          </div>

          {/* Count & quick filter */}
          <div className="flex items-center justify-between gap-2 border-b border-line-soft px-3 py-1.5 text-[11px] text-text-muted">
            <span>
              {loading && vessels.length === 0
                ? "Fetching all vessels from SLASH..."
                : query.trim() || availableOnly
                  ? `Showing ${filteredVessels.length} of ${counts.total} vessels`
                  : `${counts.total} vessels · ${counts.available} available${counts.assigned > 0 ? ` · ${counts.assigned} assigned` : ""}`}
            </span>
            {counts.assigned > 0 && (
              <button
                type="button"
                onClick={() => setAvailableOnly((prev) => !prev)}
                className={cn(
                  "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                  availableOnly
                    ? "bg-accent-green/15 text-accent-green"
                    : "text-text-secondary hover:bg-surface-raised hover:text-text-primary"
                )}
              >
                {availableOnly ? "Available only" : "Show available only"}
              </button>
            )}
          </div>

          {/* Error banner */}
          {loadError && (
            <div className="flex items-start justify-between gap-2 border-b border-amber/20 bg-amber/10 px-3 py-2 text-xs text-amber">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  {loadError} You can still paste a Vessel ID above to add it manually.
                </span>
              </div>
              {onRefresh && (
                <button
                  type="button"
                  onClick={onRefresh}
                  className="shrink-0 font-semibold underline hover:no-underline"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {/* Vessel list */}
          <div id={listboxId} role="listbox" className="max-h-60 overflow-y-auto divide-y divide-line-soft">
            {loading && vessels.length === 0 ? (
              <div className="flex items-center justify-center gap-2 px-4 py-6 text-xs text-text-muted">
                <Loader2 className="size-4 animate-spin text-accent-blue" />
                Loading vessels...
              </div>
            ) : filteredVessels.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-text-muted">
                <Ship className="mx-auto mb-1.5 size-5 opacity-40" />
                {vessels.length === 0
                  ? "No vessels found in SLASH."
                  : `No vessels matching "${query.trim()}".`}
              </div>
            ) : (
              filteredVessels.map((v, idx) => {
                const selected = v.vesselId === value;
                const assignedElsewhere = isVesselAssignedElsewhere(v);
                const takenInForm = !selected && takenSet.has(v.vesselId);
                const disabled = assignedElsewhere || takenInForm;
                const highlighted = idx === highlightedIndex;

                return (
                  <button
                    key={v.vesselId}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    disabled={disabled}
                    onMouseEnter={() => {
                      if (!disabled) setHighlightedIndex(idx);
                    }}
                    onClick={() => selectOption(v.vesselId, v.name)}
                    className={cn(
                      "flex w-full items-start justify-between gap-3 px-3.5 py-2.5 text-left transition-colors",
                      disabled
                        ? "cursor-not-allowed opacity-55"
                        : "cursor-pointer hover:bg-surface-raised",
                      selected && "bg-accent-blue/10",
                      highlighted && !disabled && !selected && "bg-surface-raised"
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            "size-2 shrink-0 rounded-full",
                            v.serviceLineActive ? "bg-accent-green" : "bg-text-muted/60"
                          )}
                        />
                        <span className="truncate text-xs font-semibold text-text-primary">
                          {v.name}
                        </span>
                        {v.vesselName && v.vesselName !== v.name && (
                          <span className="truncate text-[11px] text-text-muted">
                            ({v.vesselName})
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-text-muted">
                        {v.vesselId}
                        {v.serviceLineNumber ? ` · ${v.serviceLineNumber}` : ""}
                        {v.kitSerialNumbers.length > 0 ? ` · ${v.kitSerialNumbers[0]}` : ""}
                      </p>
                      {assignedElsewhere && v.assignedCustomerName && (
                        <p className="mt-0.5 truncate text-[11px] text-amber/90">
                          Linked to {v.assignedCustomerName} ({v.assignedAccountNumber})
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
                      {selected ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-accent-green/15 px-2 py-0.5 text-[10px] font-semibold text-accent-green">
                          <Check className="size-3" />
                          Selected
                        </span>
                      ) : takenInForm ? (
                        <span className="rounded-full bg-accent-blue/15 px-2 py-0.5 text-[10px] font-semibold text-accent-blue">
                          Selected above
                        </span>
                      ) : assignedElsewhere ? (
                        <span
                          className="rounded-full bg-amber/15 px-2 py-0.5 text-[10px] font-semibold text-amber"
                          title={
                            v.assignedCustomerName
                              ? `Already assigned to ${v.assignedCustomerName} (${v.assignedAccountNumber})`
                              : `Already assigned to ${v.assignedAccountNumber}`
                          }
                        >
                          Assigned · {v.assignedAccountNumber}
                        </span>
                      ) : (
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                            v.serviceLineActive
                              ? "bg-accent-green/15 text-accent-green"
                              : "bg-surface-raised text-text-muted"
                          )}
                        >
                          {v.serviceLineActive ? "Active" : "Inactive"}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Manual custom ID fallback */}
          {showCustomOption && (
            <div className="border-t border-line bg-surface-raised/60 p-2">
              <button
                type="button"
                onClick={() => selectOption(trimmedQuery, trimmedQuery)}
                className="flex w-full items-center justify-between gap-2 rounded-lg border border-dashed border-line px-3 py-2 text-left text-xs text-text-secondary transition-colors hover:border-accent-blue/50 hover:bg-surface hover:text-text-primary"
              >
                <span className="truncate">
                  Use custom Vessel ID:{" "}
                  <span className="font-mono font-semibold text-text-primary">{trimmedQuery}</span>
                </span>
                <span className="shrink-0 text-[11px] text-accent-blue">Use ID</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

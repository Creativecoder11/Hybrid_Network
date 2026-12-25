"use client";

import { useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { USAGE_RANGES } from "@/lib/portal/usageRange";
import { cn } from "@/lib/utils/cn";

export function UsageRangeFilter({ value }: { value: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex items-center gap-2" aria-busy={pending}>
      {pending && <Loader2 className="size-4 animate-spin text-text-muted" aria-label="Loading usage" />}
      <div role="group" aria-label="Time range" className="flex rounded-lg border border-line bg-surface-raised p-1">
        {USAGE_RANGES.map((r) => (
          <button
            key={r.value}
            type="button"
            aria-pressed={r.value === value}
            disabled={pending}
            onClick={() => startTransition(() => router.replace(`${pathname}?range=${r.value}`, { scroll: false }))}
            className={cn(
              "whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              r.value === value ? "bg-accent-green/15 text-accent-green" : "text-text-secondary hover:text-text-primary"
            )}
          >
            {r.label}
          </button>
        ))}
      </div>
    </div>
  );
}

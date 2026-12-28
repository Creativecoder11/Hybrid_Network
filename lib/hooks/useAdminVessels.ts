"use client";

import useSWR from "swr";
import type { VesselOption } from "@/lib/types/admin";

type VesselsApiResponse = {
  vessels: VesselOption[];
  error: string | null;
};

async function fetchAdminVessels(url: string): Promise<VesselsApiResponse> {
  const res = await fetch(url, { cache: "no-store" });
  const body = (await res.json().catch(() => null)) as Partial<VesselsApiResponse> | null;
  if (!res.ok) {
    return {
      vessels: [],
      error: body?.error || `Failed to load vessels (${res.status}).`,
    };
  }
  return {
    vessels: Array.isArray(body?.vessels) ? body.vessels : [],
    error: body?.error ?? null,
  };
}

export function useAdminVessels(enabled = true) {
  const { data, error, isLoading, isValidating, mutate } = useSWR<VesselsApiResponse>(
    enabled ? "/api/admin/vessels" : null,
    fetchAdminVessels,
    {
      revalidateOnFocus: false,
      dedupingInterval: 15_000,
      keepPreviousData: true,
    }
  );

  return {
    vessels: data?.vessels ?? [],
    isLoading: enabled && isLoading && !data,
    isValidating,
    error: data?.error ?? (error instanceof Error ? error.message : null),
    refresh: () => void mutate(),
  };
}

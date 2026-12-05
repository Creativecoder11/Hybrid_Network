"use client";

import { useEffect, useState } from "react";
import { listActivePlanOptionsAction } from "@/lib/actions/plans";
import type { PlanOption } from "@/lib/types/admin";

/**
 * Starts from the plans the page rendered with, then replaces them with the live list
 * from the database. A plan edited after the page loaded (or while it sat in the client
 * router cache) therefore shows its current name, price and active status in the form.
 * If the request fails or isn't authorised, the page's plans stay in place.
 */
export function useActivePlanOptions(initial: PlanOption[]): PlanOption[] {
  const [plans, setPlans] = useState(initial);

  useEffect(() => {
    let cancelled = false;
    listActivePlanOptionsAction()
      .then((list) => {
        if (!cancelled && list) setPlans(list);
      })
      .catch((err) => console.error("[plans] could not refresh plan options:", err));
    return () => {
      cancelled = true;
    };
  }, []);

  return plans;
}

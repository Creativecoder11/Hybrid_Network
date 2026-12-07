// A Customer Account can hold several service plans at once: one ACTIVE
// Subscription document per plan entry. Each entry may cover only some of the
// account's kits; an empty kit list means it covers every kit on the account.
// Pure helpers (no database) so the rules can be unit tested.

export type AccountPlanEntry = {
  /** Existing Subscription id; empty for an entry the admin just added. */
  subscriptionId: string;
  planId: string;
  staticIp: string;
  kits: string[];
};

export type ActivePlanSubscription = {
  id: string;
  planId: string;
  staticIp: string;
  kits: string[];
};

/**
 * Keeps only kits that are on the account. Returns [] ("every kit") when none
 * are picked or every kit is picked, so a plan that covered all kits keeps
 * covering kits added to the account later.
 */
export function normalizePlanKits(selected: string[], accountKits: string[]): string[] {
  const onAccount = new Set(accountKits);
  const kept = Array.from(new Set(selected)).filter((k) => onAccount.has(k));
  return kept.length === 0 || kept.length === onAccount.size ? [] : kept;
}

export type PlanSyncPlan = {
  create: Omit<AccountPlanEntry, "subscriptionId">[];
  update: { id: string; planId: string; staticIp: string; kits: string[]; previousPlanId: string | null }[];
  /** Active subscriptions no longer in the form: ended, never deleted (bills point at them). */
  end: { id: string; planId: string }[];
};

/**
 * What to change so the account's active subscriptions match the submitted
 * entries. Entries whose subscriptionId isn't one of the account's active
 * subscriptions are treated as new, so a stale or forged id can't touch
 * another account's subscription.
 */
export function diffAccountPlans(
  active: ActivePlanSubscription[],
  entries: AccountPlanEntry[],
  accountKits: string[]
): PlanSyncPlan {
  const byId = new Map(active.map((s) => [s.id, s]));
  const kept = new Set<string>();
  const result: PlanSyncPlan = { create: [], update: [], end: [] };

  for (const entry of entries) {
    const kits = normalizePlanKits(entry.kits, accountKits);
    const existing = entry.subscriptionId ? byId.get(entry.subscriptionId) : undefined;
    if (!existing || kept.has(existing.id)) {
      result.create.push({ planId: entry.planId, staticIp: entry.staticIp, kits });
      continue;
    }
    kept.add(existing.id);
    const sameKits = existing.kits.length === kits.length && existing.kits.every((k, i) => k === kits[i]);
    if (existing.planId !== entry.planId || existing.staticIp !== entry.staticIp || !sameKits) {
      result.update.push({
        id: existing.id,
        planId: entry.planId,
        staticIp: entry.staticIp,
        kits,
        previousPlanId: existing.planId !== entry.planId ? existing.planId : null,
      });
    }
  }

  for (const s of active) {
    if (!kept.has(s.id)) result.end.push({ id: s.id, planId: s.planId });
  }
  return result;
}

/** "Starlink 500GB ×2 + Voice 100": plan names in order, repeats counted. */
export function joinPlanNames(names: string[]): string {
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  return Array.from(counts.entries())
    .map(([name, count]) => (count > 1 ? `${name} ×${count}` : name))
    .join(" + ");
}

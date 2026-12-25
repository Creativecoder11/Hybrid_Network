export type UsageTone = "green" | "amber" | "red";

/**
 * Color threshold for monthly data allowance usage:
 * - Below 50% (or unlimited / no allowance): "green" (normal)
 * - 50% up to (but not including) 100%: "amber"
 * - 100% or above (reached / exceeded limit): "red"
 */
export function getUsageTone(
  used: number | null | undefined,
  allowance: number | null | undefined
): UsageTone {
  if (used == null || allowance == null || allowance <= 0) return "green";
  const pct = (used / allowance) * 100;
  if (pct >= 100) return "red";
  if (pct >= 50) return "amber";
  return "green";
}

/** Text color class for usage figures based on allowance thresholds. */
export function getUsageTextClass(
  used: number | null | undefined,
  allowance: number | null | undefined
): string {
  const tone = getUsageTone(used, allowance);
  if (tone === "red") return "text-red";
  if (tone === "amber") return "text-amber";
  return "text-text-primary";
}

/** Hex stroke/fill color for chart elements (e.g. UsageDonut). */
export function getUsageHexColor(
  used: number | null | undefined,
  allowance: number | null | undefined
): string {
  const tone = getUsageTone(used, allowance);
  if (tone === "red") return "#F87171";
  if (tone === "amber") return "#F59E0B";
  return "#4ADE80";
}

import { useMemo } from "react";
import { creativeCategories, eventTypes } from "@/data/categories";
import type { ClientOnboardingProgress } from "@/services/backend/types";
import { useClientOnboarding } from "@/services/queries";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { CategorySlug, GigBudgetMode } from "@/types/marketplace";

export type ClientPrefill = ClientOnboardingProgress["prefill"];

/** Rupee ranges for the C4 budget bands. Top band has no ceiling, so the person fills it in. */
const BUDGET_BANDS_INR: Record<string, { min: number | null; max: number | null }> = {
  under_5k: { min: 1, max: 5_000 },
  "5k_to_15k": { min: 5_000, max: 15_000 },
  "15k_to_50k": { min: 15_000, max: 50_000 },
  above_50k: { min: 50_000, max: null },
};

/** The client's saved onboarding answers, once they have finished it. Null for everyone else. */
export function useClientPrefill(): ClientPrefill | null {
  const { viewer } = useMarketplace();
  const enabled = Boolean(viewer && viewer.activeRole === "client" && viewer.onboarding.client === "complete");
  const { data } = useClientOnboarding({ enabled });
  return useMemo(() => (enabled && data?.completed ? data.prefill : null), [enabled, data]);
}

export function prefillCategory(prefill: ClientPrefill | null): CategorySlug | "" {
  const first = prefill?.categories.find((slug) => creativeCategories.some((item) => item.slug === slug));
  return (first as CategorySlug | undefined) ?? "";
}

interface GigFields {
  city: string;
  eventType: string;
  budgetMode: GigBudgetMode;
  budgetMinInr: number | null;
  budgetMaxInr: number | null;
}

/** Only fills fields that are still empty, so it never overwrites what the person typed. */
export function gigDraftPrefill(prefill: ClientPrefill | null, current: GigFields): Partial<GigFields> {
  if (!prefill) return {};
  const patch: Partial<GigFields> = {};
  if (!current.city && prefill.city) patch.city = prefill.city;
  const eventType = prefill.eventTypes.find((value) => (eventTypes as readonly string[]).includes(value));
  if (!current.eventType && eventType) patch.eventType = eventType;
  if (current.budgetMinInr === null && current.budgetMaxInr === null) {
    const band = prefill.budgetBand ? BUDGET_BANDS_INR[prefill.budgetBand] : undefined;
    if (band) Object.assign(patch, { budgetMode: "range" as const, budgetMinInr: band.min, budgetMaxInr: band.max });
    else if (prefill.budgetBand === "not_sure") patch.budgetMode = "open_to_quotes";
  }
  return patch;
}

import { useCallback, useEffect, useState } from "react";
import { toUserMessage } from "@/domain/errors";
import type { ArtistReviewsPage, MyReview, ReviewCursor } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";

/** The signed-in artist's reviews, newest first, a page at a time. */
export function useMyReviews() {
  const { backend } = useMarketplace();
  const [data, setData] = useState<ArtistReviewsPage | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (cursor?: ReviewCursor) => {
    setLoading(true);
    setError("");
    try {
      const next = await backend.market.listMyReviews(cursor);
      setData((current) => (cursor && current ? { ...next, items: [...current.items, ...next.items] } : next));
    } catch (cause) {
      setError(toUserMessage(cause, "We couldn't load your reviews."));
    } finally {
      setLoading(false);
    }
  }, [backend]);

  useEffect(() => {
    void load();
  }, [load]);

  const replace = useCallback((id: string, patch: Partial<MyReview>) => {
    setData((current) => current && { ...current, items: current.items.map((item) => (item.id === id ? { ...item, ...patch } : item)) });
  }, []);

  return { data, error, loading, load, replace };
}

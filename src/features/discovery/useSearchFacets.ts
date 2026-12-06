import { useCallback, useEffect, useState } from "react";
import type { SearchFacets } from "@/domain/artistSearch";
import { toUserMessage } from "@/domain/errors";
import { useMarketplace } from "@/state/MarketplaceContext";

/** Category counts, top cities and the price range. The server caches them for ten minutes. */
export function useSearchFacets(): { facets: SearchFacets | null; loading: boolean; error: string | null; retry: () => void } {
  const { backend } = useMarketplace();
  const [facets, setFacets] = useState<SearchFacets | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    backend.market.getSearchFacets()
      .then((value) => { if (active) setFacets(value); })
      .catch((reason: unknown) => { if (active) setError(toUserMessage(reason, "We couldn't load the filters.")); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [backend, attempt]);
  return { facets, loading, error, retry: useCallback(() => setAttempt((value) => value + 1), []) };
}

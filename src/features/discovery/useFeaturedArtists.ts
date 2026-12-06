import { useQuery } from "@tanstack/react-query";
import type { SearchArtistsInput, SearchArtistsResult } from "@/domain/artistSearch";
import { useMarketplace } from "@/state/MarketplaceContext";

/** The strip on the home page changes slowly, so ten minutes old is fresh enough. */
export const FEATURED_ARTISTS_STALE_MS = 10 * 60_000;

export const FEATURED_ARTISTS_INPUT: SearchArtistsInput = { sort: "best", limit: 4 };

/**
 * Top artists for the home page, from `searchArtists` with a small limit. Cached for ten minutes
 * and not refetched on focus. It never holds the page back: the hero and copy paint first and
 * the strip fills in below them.
 */
export function useFeaturedArtists(input: SearchArtistsInput = FEATURED_ARTISTS_INPUT) {
  const { backend } = useMarketplace();
  const query = useQuery<SearchArtistsResult>({
    queryKey: ["marketplace", "featured-artists", input],
    queryFn: () => backend.market.searchArtists(input),
    staleTime: FEATURED_ARTISTS_STALE_MS,
    gcTime: FEATURED_ARTISTS_STALE_MS,
    refetchOnWindowFocus: false,
  });
  return {
    items: query.data?.items ?? [],
    loading: query.isPending,
    error: query.isError ? "We couldn't load artists. Check your connection and try again." : null,
    retry: () => void query.refetch(),
  };
}

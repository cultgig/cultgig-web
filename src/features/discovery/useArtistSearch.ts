import { useCallback, useEffect, useRef, useState } from "react";
import type { ArtistCardDto, SearchArtistsInput } from "@/domain/artistSearch";
import { toUserMessage } from "@/domain/errors";
import { useMarketplace } from "@/state/MarketplaceContext";

export interface ArtistSearchState {
  items: ArtistCardDto[];
  /** First page only, capped by the server. */
  approximateCount: number | null;
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  /** The next page failed; the pages already shown are still good. */
  loadMoreError: string | null;
  loadMore: () => void;
  retry: () => void;
}

/**
 * One server search at a time: a changed input drops whatever was in flight, and the next page is
 * fetched only on request. Pass `null` to stay idle.
 */
export function useArtistSearch(input: SearchArtistsInput | null): ArtistSearchState {
  const { backend } = useMarketplace();
  const [items, setItems] = useState<ArtistCardDto[]>([]);
  const [approximateCount, setApproximateCount] = useState<number | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(input !== null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  const key = input ? JSON.stringify(input) : "";

  useEffect(() => {
    if (!key) {
      setLoading(false);
      return;
    }
    const mine = ++generation.current;
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    setLoadMoreError(null);
    backend.market.searchArtists(JSON.parse(key) as SearchArtistsInput).then((page) => {
      if (mine !== generation.current) return;
      setItems(page.items);
      setNextCursor(page.nextCursor);
      setApproximateCount(page.approximateCount ?? null);
    }).catch((reason: unknown) => {
      if (mine !== generation.current) return;
      setItems([]);
      setNextCursor(null);
      setApproximateCount(null);
      setError(toUserMessage(reason, "We couldn't load artists. Check your connection and try again."));
    }).finally(() => {
      if (mine === generation.current) setLoading(false);
    });
    return () => { generation.current += 1; };
  }, [backend, key, attempt]);

  const loadMore = useCallback(() => {
    if (!key || !nextCursor || loadingMore) return;
    const mine = generation.current;
    setLoadingMore(true);
    setLoadMoreError(null);
    backend.market.searchArtists({ ...(JSON.parse(key) as SearchArtistsInput), cursor: nextCursor }).then((page) => {
      if (mine !== generation.current) return;
      setItems((current) => {
        const seen = new Set(current.map((item) => item.id));
        return [...current, ...page.items.filter((item) => !seen.has(item.id))];
      });
      setNextCursor(page.nextCursor);
    }).catch((reason: unknown) => {
      if (mine === generation.current) setLoadMoreError(toUserMessage(reason, "We couldn't load more artists. Check your connection and try again."));
    }).finally(() => {
      if (mine === generation.current) setLoadingMore(false);
    });
  }, [backend, key, nextCursor, loadingMore]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { items, approximateCount, hasMore: nextCursor !== null, loading, loadingMore, error, loadMoreError, loadMore, retry };
}

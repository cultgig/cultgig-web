import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { isDomainError, toUserMessage } from "../domain/errors";
import type { Backend, MarketplaceSnapshot } from "../services/backend";
import { identifyPostHogUser, resetPostHogUser } from "../lib/posthog";
import { trackViewerMilestones, withAnalytics } from "../lib/funnel";
import { queryClient } from "../lib/queryClient";
import { queryKeys } from "../services/queries/keys";

const EMPTY_SNAPSHOT: MarketplaceSnapshot = {
  viewer: null,
  settings: null,
  notificationPrefs: null,
  unreadNotificationCount: 0,
  artists: [],
  myArtistProfile: null,
  myClientProfile: null,
  gigs: [],
  applications: [],
  conversations: [],
  bookings: [],
  notifications: [],
  savedArtistIds: [],
  reviews: [],
  supportTickets: [],
};

interface MarketplaceContextValue extends MarketplaceSnapshot {
  backend: Backend;
  /** True until the first snapshot (including session restore) has loaded. */
  loading: boolean;
  /** Set when the snapshot could not be loaded (network/backend failure). */
  loadError: string | null;
  refresh: () => Promise<boolean>;
  pendingWrites: number;
  /** Drop every cached record (sign-out). Call `refresh` afterwards to load the public data again. */
  reset: () => void;
  /**
   * Run a backend action: shows a success toast (optional), turns failures into a user-safe toast,
   * and refreshes the snapshot. Resolves to the action result, or `undefined` if it failed.
   */
  run: <T>(action: (backend: Backend) => Promise<T>, options?: { success?: string; silent?: boolean }) => Promise<T | undefined>;
}

const MarketplaceContext = createContext<MarketplaceContextValue | null>(null);

export function MarketplaceProvider({ backend: source, children }: { backend: Backend; children: ReactNode }) {
  const backend = useMemo(() => withAnalytics(source), [source]);
  const [snapshot, setSnapshot] = useState<MarketplaceSnapshot>(EMPTY_SNAPSHOT);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingWrites, setPendingWrites] = useState(0);
  const requestId = useRef(0);
  const hasData = useRef(false);

  const refresh = useCallback(async () => {
    const current = ++requestId.current;
    try {
      const next = await backend.market.snapshot();
      if (current === requestId.current) {
        hasData.current = true;
        setSnapshot(next);
        const userId = next.viewer?.id ?? null;
        queryClient.setQueryData(queryKeys.snapshot(userId), next);
        queryClient.setQueryData(queryKeys.notifications(userId), next.notifications);
        setLoadError(null);
        return true;
      }
      return false;
    } catch (error) {
      // Already showing data? Keep it; the banner offers another try.
      if (isDomainError(error) && error.code === "unavailable" && hasData.current) return false;
      if (current === requestId.current) setLoadError(toUserMessage(error, "We couldn't load Cultgig. Check your connection and try again."));
      return false;
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, [backend]);

  const reset = useCallback(() => {
    hasData.current = false;
    requestId.current += 1; // discard responses still in flight for the previous account
    setSnapshot(EMPTY_SNAPSHOT);
    setLoadError(null);
    setLoading(true);
  }, []);

  useEffect(() => {
    void refresh();
    return backend.market.subscribe(() => void refresh());
  }, [backend, refresh]);

  const identified = useRef(false);
  useEffect(() => {
    if (snapshot.viewer) {
      identified.current = true;
      // No roles or onboarding state here: PostHog persists person properties in the browser.
      identifyPostHogUser(snapshot.viewer.id);
      trackViewerMilestones(snapshot.viewer, snapshot.notifications, snapshot.bookings);
    } else if (identified.current && !loading) {
      identified.current = false;
      resetPostHogUser();
    }
  }, [snapshot.viewer, snapshot.notifications, snapshot.bookings, loading]);

  const run = useCallback<MarketplaceContextValue["run"]>(
    async (action, options) => {
      setPendingWrites((count) => count + 1);
      try {
        const result = await action(backend);
        if (options?.success) toast.success(options.success);
        return result;
      } catch (error) {
        if (!options?.silent) toast.error(toUserMessage(error));
        return undefined;
      } finally {
        try {
          await refresh();
        } finally {
          setPendingWrites((count) => Math.max(0, count - 1));
        }
      }
    },
    [backend, refresh],
  );

  const value = useMemo<MarketplaceContextValue>(
    () => ({ ...snapshot, backend, loading, loadError, refresh, pendingWrites, reset, run }),
    [snapshot, backend, loading, loadError, refresh, pendingWrites, reset, run],
  );

  return <MarketplaceContext.Provider value={value}>{children}</MarketplaceContext.Provider>;
}

export function useMarketplace(): MarketplaceContextValue {
  const ctx = useContext(MarketplaceContext);
  if (!ctx) throw new Error("useMarketplace() must be used inside <MarketplaceProvider>");
  return ctx;
}

export function useMarketplaceWritePending(): boolean {
  return (useContext(MarketplaceContext)?.pendingWrites ?? 0) > 0;
}

import { useEffect, useRef } from "react";
import { useAuth, useClerk } from "@clerk/clerk-react";
import { resetPostHogUser } from "@/lib/posthog";
import { useMarketplace } from "@/state/MarketplaceContext";
import { clearSessionCaches } from "./session";
import { setClerkSessionHandlers } from "./sessionToken";

/**
 * Keeps app data in step with the Clerk session, however it changes: the header button, Clerk's own
 * UI, another tab or an expired session. Rendered only when Clerk is enabled.
 */
export function ClerkSessionBridge() {
  const { getToken, isLoaded, userId } = useAuth();
  const { signOut } = useClerk();
  const { refresh, reset } = useMarketplace();
  const previous = useRef<string | null>(null);

  useEffect(() => {
    setClerkSessionHandlers({ getToken, signOut });
    return () => setClerkSessionHandlers(null);
  }, [getToken, signOut]);

  useEffect(() => {
    if (!isLoaded) return;
    const before = previous.current;
    const after = userId ?? null;
    previous.current = after;
    if (before && before !== after) {
      clearSessionCaches();
      reset();
    } else if (!after) {
      resetPostHogUser(); // signed out while the tab was closed
    }
    if (before !== after) void refresh();
  }, [isLoaded, userId, refresh, reset]);

  return null;
}

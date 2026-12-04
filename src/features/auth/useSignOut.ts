import { useClerk } from "@clerk/clerk-react";
import { toast } from "sonner";
import { clerkEnabled } from "@/config/env";
import { useRouter } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import { clearSessionCaches } from "./session";

function useClerkSignOut() {
  const { signOut } = useClerk();
  return async () => {
    try {
      await signOut({ redirectUrl: "/" });
      clearSessionCaches();
      toast.success("You're signed out.");
    } catch {
      toast.error("We couldn't sign you out. Check your connection and try again.");
    }
  };
}

function useDemoSignOut() {
  const { run } = useMarketplace();
  const { navigate } = useRouter();
  return async () => {
    await run((b) => b.auth.signOut(), { success: "You're signed out." });
    clearSessionCaches();
    navigate("/");
  };
}

/** Chosen once at startup, so the hook order never changes between renders. */
export const useSignOut = clerkEnabled ? useClerkSignOut : useDemoSignOut;

import { useState, type ReactNode } from "react";
import { ClerkFailed, useAuth, useUser } from "@clerk/clerk-react";
import { PaintBrush } from "@phosphor-icons/react";
import { WorkspaceShell } from "@/components/layout/WorkspaceShell";
import { ErrorState, PageSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { clerkEnabled } from "@/config/env";
import { useSignOut } from "@/features/auth/useSignOut";
import { Link, Navigate, useRouter } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { MarketplaceRole, UserAccount } from "@/types/marketplace";

/**
 * Route guards are a UX convenience only. Authorisation is enforced by the backend on every
 * request (see services/backend), so a user who bypasses these guards still can't read or change
 * anything that isn't theirs. Roles and onboarding come from the server snapshot, never from Clerk.
 */
type Session =
  | { status: "loading" }
  | { status: "signed-out" }
  | { status: "error"; message: string }
  | { status: "ready"; viewer: UserAccount };

function useClerkSession(): Session {
  const { isLoaded, isSignedIn } = useAuth();
  const { user } = useUser();
  const { viewer, loading, loadError } = useMarketplace();
  if (!isLoaded) return { status: "loading" };
  if (!isSignedIn) return { status: "signed-out" };
  if (loading) return { status: "loading" };
  if (loadError) return { status: "error", message: loadError };
  // Right after sign-in the snapshot can still be the anonymous (or previous account's) one.
  if (!viewer || viewer.id !== user?.id) return { status: "loading" };
  return { status: "ready", viewer };
}

function useDemoSession(): Session {
  const { viewer, loading, loadError } = useMarketplace();
  if (loading) return { status: "loading" };
  if (loadError) return { status: "error", message: loadError };
  return viewer ? { status: "ready", viewer } : { status: "signed-out" };
}

/** Chosen once at startup, so the hook order never changes between renders. */
const useSession = clerkEnabled ? useClerkSession : useDemoSession;

function SessionGate({ errorTitle, children }: { errorTitle: string; children: (viewer: UserAccount) => ReactNode }) {
  const session = useSession();
  const { refresh } = useMarketplace();
  const signOut = useSignOut();
  const { pathname, search } = useRouter();

  if (session.status === "signed-out") return <Navigate to={`/sign-in?redirect=${encodeURIComponent(pathname + search)}`} />;
  if (session.status === "error")
    return (
      <div className="page-container space-y-4 py-12">
        <ErrorState title={errorTitle} description={session.message} onRetry={() => void refresh()} />
        <div className="text-center">
          <Button variant="ghost" onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
      </div>
    );
  if (session.status === "loading")
    return (
      <>
        <PageSkeleton />
        {clerkEnabled && (
          <ClerkFailed>
            <div className="page-container pb-12">
              <ErrorState title="Sign-in couldn't load" description="Check your connection or content blocker, then try again." onRetry={() => window.location.reload()} />
            </div>
          </ClerkFailed>
        )}
      </>
    );
  return <>{children(session.viewer)}</>;
}

export function RequireAuth({ children, bare = false }: { children: ReactNode; bare?: boolean }) {
  const { pathname } = useRouter();
  // Shared signed-in pages (messages, bookings, settings) render inside the active role's workspace.
  const isWorkspacePage = !pathname.startsWith("/onboarding") && !pathname.startsWith("/checkout");
  return (
    <SessionGate errorTitle="We couldn't load your account">
      {(viewer) => (bare || !isWorkspacePage ? children : <WorkspaceShell role={viewer.activeRole}>{children}</WorkspaceShell>)}
    </SessionGate>
  );
}

function BecomeArtistPrompt() {
  const { run } = useMarketplace();
  const { navigate, pathname } = useRouter();
  const [busy, setBusy] = useState(false);

  const becomeArtist = async () => {
    setBusy(true);
    const added = await run((b) => b.market.addRole("artist").then(() => true));
    setBusy(false);
    if (added) navigate(`/onboarding/artist?next=${encodeURIComponent(pathname)}`);
  };

  return (
    <main id="main-content" className="page-container flex min-h-[55vh] flex-col items-center justify-center gap-4 py-16 text-center">
      <PaintBrush size={32} className="text-brand" aria-hidden />
      <h1 className="type-title text-ink-strong">Become an artist</h1>
      <p className="max-w-lg type-body-lg text-ink-secondary">
        This is the artist workspace. Add an artist profile to your account to show your work, apply to gigs and take bookings. Your client account stays as it is.
      </p>
      <div className="flex flex-wrap justify-center gap-3 pt-2">
        <Button onClick={() => void becomeArtist()} disabled={busy}>
          {busy ? "Setting up…" : "Become an artist"}
        </Button>
        <Button asChild variant="outline">
          <Link to="/client/dashboard">Go to my client workspace</Link>
        </Button>
      </div>
    </main>
  );
}

export function RequireRole({ role, children }: { role: MarketplaceRole; children: ReactNode }) {
  const { pathname } = useRouter();
  return (
    <SessionGate errorTitle="We couldn't load your workspace">
      {(viewer) => {
        if (!viewer.roles.includes(role)) {
          if (!viewer.roles.length) return <Navigate to="/onboarding" />;
          if (role === "artist") return <BecomeArtistPrompt />;
        }
        // Users who haven't finished onboarding for this role are sent to set it up.
        if (!viewer.roles.includes(role) || viewer.onboarding[role] !== "complete") {
          return <Navigate to={`/onboarding/${role}?next=${encodeURIComponent(pathname)}`} />;
        }
        return <WorkspaceShell role={role}>{children}</WorkspaceShell>;
      }}
    </SessionGate>
  );
}

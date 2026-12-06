import { useEffect, useRef, useState, type ReactNode } from "react";
import { ClerkFailed, ClerkLoading, SignIn, SignUp, useAuth } from "@clerk/react";
import { Flask } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Wordmark } from "@/components/layout/SiteHeader";
import { ErrorState, PageSkeleton } from "@/components/shared/states";
import { Skeleton } from "@/components/ui/skeleton";
import { clerkEnabled } from "@/config/env";
import { FEATURED_DEMO_ACCOUNTS } from "@/data/demoAccounts";
import { toUserMessage } from "@/domain/errors";
import { markSignupStarted } from "@/lib/funnel";
import { embeddedAppearance } from "@/features/auth/clerkTheme";
import { clearRoleIntent, postAuthDestination, readRedirect, readRoleIntent, rememberRedirect, rememberRoleIntent } from "@/features/auth/session";
import { useSignOut } from "@/features/auth/useSignOut";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link, Navigate, safeNextPath, useRouter } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import { workspaceHome } from "@/state/selectors";

/** Every successful sign-in or sign-up lands here, where the server decides what happens next. */
const AFTER_AUTH_PATH = "/auth/callback";

/** `title` is omitted when Clerk renders its own heading inside the card. */
function AuthLayout({ title, description, children, footer }: { title?: string; description?: ReactNode; children?: ReactNode; footer?: ReactNode }) {
  return (
    <main id="main-content" className="flex min-h-[calc(100dvh-var(--header-height))] items-start justify-center bg-surface-low px-4 py-10 sm:items-center">
      <div className="w-full max-w-md space-y-6">
        <div className="space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-sm sm:p-8">
          <div className="space-y-1.5">
            <Wordmark className="inline-block" />
            {title && <h1 className="type-h1 pt-4 text-ink-strong">{title}</h1>}
            {description && <p className="type-body text-ink-secondary">{description}</p>}
          </div>
          {children}
        </div>
        {footer && <div className="space-y-2 text-center type-body-sm text-ink-secondary">{footer}</div>}
      </div>
    </main>
  );
}

function ClerkForm({ children }: { children: ReactNode }) {
  return (
    <>
      <ClerkLoading>
        <div className="space-y-3" aria-busy="true" aria-label="Loading">
          <Skeleton className="h-9 w-3/4" />
          <Skeleton className="h-12 rounded-lg" />
          <Skeleton className="h-10 rounded-md" />
          <Skeleton className="h-12 rounded-lg" />
        </div>
      </ClerkLoading>
      <ClerkFailed>
        <ErrorState title="Sign-in couldn't load" description="Check your connection or content blocker, then try again." onRetry={() => window.location.reload()} />
      </ClerkFailed>
      {children}
    </>
  );
}

/**
 * Records what the visitor asked for (`?role=`, `?redirect=`) so it survives Clerk's sub-steps and
 * the Google round trip. Only the first screen of each flow clears an older redirect.
 */
function useAuthIntent(rootPath: "/sign-in" | "/sign-up") {
  const { pathname, query } = useRouter();
  const role = query.get("role");
  const redirect = query.get("redirect");
  useEffect(() => {
    rememberRoleIntent(role);
    if (redirect || pathname === rootPath) rememberRedirect(redirect);
  }, [pathname, rootPath, role, redirect]);
  return { atRoot: pathname === rootPath, redirect };
}

const withRedirect = (path: string, redirect: string | null) => (redirect ? `${path}?redirect=${encodeURIComponent(redirect)}` : path);

function SignInFooter({ redirect }: { redirect: string | null }) {
  return (
    <p>
      New to Cultgig?{" "}
      <Link to={withRedirect("/sign-up", redirect)} className="font-semibold text-brand hover:text-brand-hover">
        Create an account
      </Link>
    </p>
  );
}

function SignUpFooter({ redirect }: { redirect: string | null }) {
  return (
    <>
      <p>
        By creating an account you agree to the <Link to="/legal/terms" className="text-brand underline underline-offset-2">terms</Link> and{" "}
        <Link to="/legal/privacy" className="text-brand underline underline-offset-2">privacy policy</Link>. Artists also agree to the{" "}
        <Link to="/legal/artist-agreement" className="text-brand underline underline-offset-2">artist agreement</Link>.
      </p>
      <p>
        Already have an account?{" "}
        <Link to={withRedirect("/sign-in", redirect)} className="font-semibold text-brand hover:text-brand-hover">
          Sign in
        </Link>
      </p>
    </>
  );
}

function ClerkSignInPage() {
  const { isSignedIn } = useAuth();
  const { atRoot, redirect } = useAuthIntent("/sign-in");
  if (isSignedIn && atRoot) return <Navigate to={AFTER_AUTH_PATH} />;
  return (
    <AuthLayout footer={<SignInFooter redirect={redirect} />}>
      <ClerkForm>
        <SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" forceRedirectUrl={AFTER_AUTH_PATH} signUpForceRedirectUrl={AFTER_AUTH_PATH} appearance={embeddedAppearance} />
      </ClerkForm>
    </AuthLayout>
  );
}

function ClerkSignUpPage() {
  const { isSignedIn } = useAuth();
  const { atRoot, redirect } = useAuthIntent("/sign-up");
  useEffect(() => {
    if (!isSignedIn) markSignupStarted();
  }, [isSignedIn]);
  if (isSignedIn && atRoot) return <Navigate to={AFTER_AUTH_PATH} />;
  return (
    <AuthLayout footer={<SignUpFooter redirect={redirect} />}>
      <ClerkForm>
        <SignUp routing="path" path="/sign-up" signInUrl="/sign-in" forceRedirectUrl={AFTER_AUTH_PATH} signInForceRedirectUrl={AFTER_AUTH_PATH} appearance={embeddedAppearance} />
      </ClerkForm>
    </AuthLayout>
  );
}

/* Demo mode never loads Clerk: the same page frame offers the sample accounts instead. */
function DemoAccounts() {
  const { backend, refresh } = useMarketplace();
  const { navigate, query } = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const signIn = async (userId: string) => {
    setBusy(true);
    setError("");
    try {
      const user = await backend.auth.signInAsDemoUser!(userId);
      await refresh();
      navigate(safeNextPath(query.get("redirect"), workspaceHome(user)), { replace: true });
    } catch (err) {
      setError(toUserMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-line-subtle bg-brand-light-subtle p-4">
      <p className="flex items-center gap-1.5 type-label text-ink">
        <Flask aria-hidden /> Try a sample account
      </p>
      <p className="type-caption text-ink-secondary">
        Demo mode: Google and email sign-in are off. These are illustrative accounts stored in this browser. No real people or payments.
      </p>
      {error && <p role="alert" className="type-caption text-status-error">{error}</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        {FEATURED_DEMO_ACCOUNTS.map((a) => (
          <button
            key={a.userId}
            type="button"
            disabled={busy}
            onClick={() => void signIn(a.userId)}
            className="rounded-lg border border-line bg-surface px-3 py-2 text-left hover:bg-surface-low disabled:opacity-60"
          >
            <span className="block type-label text-ink">{a.label}</span>
            <span className="block type-caption text-ink-secondary">{a.detail.split(" · ")[0]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function DemoAuthPage({ title, description, footer }: { title: string; description: string; footer: ReactNode }) {
  const { viewer, loading } = useMarketplace();
  const { query } = useRouter();
  if (loading) return <PageSkeleton rows={1} />;
  if (viewer) return <Navigate to={safeNextPath(query.get("redirect"), workspaceHome(viewer))} />;
  return (
    <AuthLayout title={title} description={description} footer={footer}>
      <DemoAccounts />
    </AuthLayout>
  );
}

export function SignInPage() {
  usePageMeta("Sign in", "Sign in to your Cultgig account.");
  const { query } = useRouter();
  if (clerkEnabled) return <ClerkSignInPage />;
  return <DemoAuthPage title="Welcome to Cultgig" description="Sign in to manage gigs, messages and bookings." footer={<SignInFooter redirect={query.get("redirect")} />} />;
}

export function SignUpPage() {
  usePageMeta("Create your account", "Join Cultgig as an artist or a client.");
  const { query } = useRouter();
  if (clerkEnabled) return <ClerkSignUpPage />;
  return (
    <DemoAuthPage
      title="Create your Cultgig account"
      description="One account works for hiring and for offering your services. You can add the other role any time."
      footer={<SignUpFooter redirect={query.get("redirect")} />}
    />
  );
}

/**
 * After Clerk signs the user in: ask the server who they are (`me`), pass on the role they asked
 * for (`addRole`), then route from what the server says.
 */
function ClerkAuthCallback() {
  const { isLoaded, isSignedIn } = useAuth();
  const { backend, refresh } = useMarketplace();
  const { navigate } = useRouter();
  const signOut = useSignOut();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const started = useRef(-1);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || started.current === attempt) return;
    started.current = attempt;
    void (async () => {
      try {
        let profile = await backend.market.me();
        const intent = readRoleIntent();
        if (intent) {
          await backend.market.addRole(intent);
          clearRoleIntent();
          profile = await backend.market.me();
        }
        const redirect = readRedirect();
        rememberRedirect(null);
        await refresh();
        navigate(postAuthDestination(profile, redirect), { replace: true });
      } catch (e) {
        setError(toUserMessage(e, "We couldn't reach Cultgig. Check your connection and try again."));
      }
    })();
  }, [isLoaded, isSignedIn, attempt, backend, refresh, navigate]);

  if (isLoaded && !isSignedIn) return <Navigate to="/sign-in" />;
  return (
    <AuthLayout title={error ? "Sign-in didn't complete" : "Signing you in…"} description={error || "One moment."}>
      {!error && (
        <div className="space-y-3" aria-busy="true" aria-label="Loading your account">
          <Skeleton className="h-9 w-3/4" />
          <Skeleton className="h-24 rounded-lg" />
          <Skeleton className="h-12 rounded-lg" />
        </div>
      )}
      {error && (
        <div className="space-y-2">
          <Button
            className="w-full"
            onClick={() => {
              setError("");
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </Button>
          <Button variant="ghost" className="w-full" onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
      )}
    </AuthLayout>
  );
}

export function AuthCallbackPage() {
  usePageMeta("Signing you in");
  return clerkEnabled ? <ClerkAuthCallback /> : <Navigate to="/sign-in" />;
}

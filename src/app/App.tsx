import { Suspense, useEffect, useState } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DemoModeControl } from "@/components/layout/DemoModeControl";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { ServiceBanners } from "@/components/shared/ServiceBanners";
import { OfflineBanner } from "@/components/shared/OfflineBanner";
import { ErrorBoundary, PageSkeleton } from "@/components/shared/states";
import { RouterProvider, useRouter } from "@/lib/router";
import { initBackend, type BackendInit } from "@/services/backend";
import { MarketplaceProvider } from "@/state/MarketplaceContext";
import { ConfigurationErrorPage } from "@/pages/shared/ConfigurationErrorPage";
import { clerkEnabled } from "@/config/env";
import { ClerkSessionBridge } from "@/features/auth/ClerkSessionBridge";
import { capturePostHogPageView } from "@/lib/posthog";
import { resolveRoute } from "./routes";
import { useApiWakeup } from "@/hooks/useApiWakeup";
import { LegalConsentGate } from "@/components/legal/LegalConsentGate";
import { AnalyticsConsentBanner } from "@/components/legal/AnalyticsConsentBanner";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";

function Shell({ wakeupState, retryWakeup }: { wakeupState: ReturnType<typeof useApiWakeup>["state"]; retryWakeup: () => void }) {
  const { pathname, search } = useRouter();
  const route = resolveRoute(pathname);
  const bare = route.layout === "bare";
  useEffect(() => {
    capturePostHogPageView(pathname, search);
  }, [pathname, search]);
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-toast focus:rounded-md focus:bg-brand focus:px-4 focus:py-2 focus:text-ink-inverse"
      >
        Skip to main content
      </a>
      {(wakeupState === "waking" || wakeupState === "stalled") && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-center gap-3 bg-status-warning-soft px-4 py-2 text-center type-body-sm text-status-warning"
        >
          <span>
            {wakeupState === "waking"
              ? "Waking up the server — the first load can take up to a minute."
              : "The server is still waking up."}
          </span>
          {wakeupState === "stalled" && (
            <button type="button" className="font-semibold underline underline-offset-2" onClick={retryWakeup}>
              Try again
            </button>
          )}
        </div>
      )}
      <SiteHeader />
      <OfflineBanner />
      <ServiceBanners />
      <AnalyticsConsentBanner />
      <div className="flex-1">
        <ErrorBoundary resetKey={pathname}>
          <Suspense fallback={<PageSkeleton />}>{route.element}</Suspense>
        </ErrorBoundary>
      </div>
      {!bare && route.layout !== "workspace" && <SiteFooter />}
      <LegalConsentGate />
      <DemoModeControl />
      <Toaster richColors closeButton />
    </div>
  );
}

/** What index.html already shows, kept on screen until the backend is ready. */
function BootShell() {
  return (
    <div className="min-h-screen bg-background" aria-busy="true">
      <div className="border-b border-line">
        <div className="page-container flex h-16 items-center">
          <span className="font-display text-wordmark font-semibold text-ink-strong">cultgig<span className="text-brand">.</span></span>
        </div>
      </div>
      <div className="page-container py-10">
        <p className="type-body-sm text-ink-secondary" role="status">Loading…</p>
      </div>
    </div>
  );
}

export default function App() {
  const [init, setInit] = useState<BackendInit | null>(null);
  const { state: wakeupState, retry: retryWakeup } = useApiWakeup();
  useEffect(() => {
    let active = true;
    void initBackend().then((result) => active && setInit(result));
    return () => {
      active = false;
    };
  }, []);
  if (!init) return <BootShell />;
  if (!init.ok) return <ConfigurationErrorPage reason={init.reason} />;
  return (
    <RouterProvider>
      <MarketplaceProvider backend={init.backend}>
        <QueryClientProvider client={queryClient}>
          {clerkEnabled && <ClerkSessionBridge />}
          <TooltipProvider delayDuration={300}>
            <Shell wakeupState={wakeupState} retryWakeup={retryWakeup} />
          </TooltipProvider>
        </QueryClientProvider>
      </MarketplaceProvider>
    </RouterProvider>
  );
}

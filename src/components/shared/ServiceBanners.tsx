import { useEffect, useState } from "react";
import { ClerkFailed, useAuth } from "@clerk/react";
import { appConfig, clerkEnabled } from "@/config/env";
import { MAINTENANCE_MESSAGE, UNAVAILABLE_MESSAGE } from "@/domain/freeLimits";
import { serviceStatus, useServiceStatus } from "@/lib/serviceStatus";
import { useMarketplace } from "@/state/MarketplaceContext";

/** Clerk normally loads in a couple of seconds. */
export const CLERK_SLOW_AFTER_MS = 12_000;

function Banner({ message, action }: { message: string; action?: { label: string; onClick: () => void; busy?: boolean } }) {
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-status-warning-soft px-4 py-2 text-center type-body-sm text-status-warning">
      <span>{message}</span>
      {action && (
        <button type="button" className="font-semibold underline underline-offset-2 touch:min-h-11" onClick={action.onClick} disabled={action.busy}>
          {action.label}
        </button>
      )}
    </div>
  );
}

const SIGN_IN_TROUBLE = "Sign-in is having trouble right now. You can still browse; signed-in pages will work again shortly.";

/** So an open tab notices that maintenance has ended. */
function useMaintenanceRecheck(maintenance: boolean): void {
  useEffect(() => {
    if (!maintenance || !appConfig.apiBaseUrl) return;
    const timer = setInterval(() => {
      void fetch(`${appConfig.apiBaseUrl}/health`, { cache: "no-store" })
        .then((response) => response.json())
        .then((body: { maintenance?: boolean }) => serviceStatus.setMaintenance(body.maintenance === true))
        .catch(() => {});
    }, 60_000);
    return () => clearInterval(timer);
  }, [maintenance]);
}

/** Public pages work without Clerk, so say what is wrong instead of leaving signed-in areas empty. */
function ClerkStatusBanner() {
  const { isLoaded } = useAuth();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (isLoaded) return setSlow(false);
    const timer = setTimeout(() => setSlow(true), CLERK_SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [isLoaded]);
  const reload = { label: "Reload", onClick: () => window.location.reload() };
  return (
    <>
      <ClerkFailed><Banner message={SIGN_IN_TROUBLE} action={reload} /></ClerkFailed>
      {slow && !isLoaded && <Banner message="Sign-in is taking longer than usual." action={reload} />}
    </>
  );
}

export function ServiceBanners() {
  const { maintenance, unavailable } = useServiceStatus();
  const { refresh } = useMarketplace();
  useMaintenanceRecheck(maintenance);
  const [retrying, setRetrying] = useState(false);
  const retry = () => {
    setRetrying(true);
    void refresh().finally(() => setRetrying(false));
  };
  return (
    <>
      {maintenance && <Banner message={MAINTENANCE_MESSAGE} />}
      {unavailable && <Banner message={UNAVAILABLE_MESSAGE} action={{ label: retrying ? "Trying…" : "Try again", onClick: retry, busy: retrying }} />}
      {clerkEnabled && <ClerkStatusBanner />}
    </>
  );
}

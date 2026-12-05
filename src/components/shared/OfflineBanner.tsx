import { WifiSlash } from "@phosphor-icons/react";
import { useOnline } from "@/hooks/useOnline";

/** The live region stays mounted so that going offline is announced. */
export function OfflineBanner() {
  const online = useOnline();
  return (
    <div role="status">
      {!online && (
        <p className="flex items-center justify-center gap-2 bg-status-warning-soft px-4 py-2 text-center type-body-sm text-status-warning">
          <WifiSlash size={16} className="shrink-0" aria-hidden />
          You're offline. Changes won't save until you reconnect.
        </p>
      )}
    </div>
  );
}

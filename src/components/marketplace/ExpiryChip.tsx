import { useEffect, useState } from "react";
import { Clock } from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { deadlineLabel, type DeadlineKind } from "@/features/negotiation/expiry";

const REFRESH_MS = 60_000;

/** How long an offer, or the 48-hour payment window, has left. Refreshes once a minute, never per second. */
export function ExpiryChip({ until, kind = "offer", className }: { until: string; kind?: DeadlineKind; className?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  const label = deadlineLabel(until, kind, now);
  if (!label) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 type-metadata",
        label.over ? "bg-surface-container text-ink-secondary" : label.urgent ? "bg-status-warning-soft text-status-warning" : "bg-surface-low text-ink-secondary",
        className,
      )}
    >
      <Clock size={12} aria-hidden /> {label.text}
    </span>
  );
}

export type DeadlineKind = "offer" | "payment";

const HOUR = 3_600_000;

/** A date-only value runs to the end of that day in India; anything else is a moment. */
export function deadlineMs(until: string): number {
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(until) ? `${until}T23:59:59+05:30` : until);
}

export interface DeadlineLabel {
  text: string;
  /** Closing within the hour, or already over. */
  urgent: boolean;
  over: boolean;
}

/**
 * Deliberately coarse: whole hours, then whole days, and "soon" for the last hour. Nobody needs a
 * ticking clock, and a label that changes once a minute at most is kind to screen readers.
 */
export function deadlineLabel(until: string, kind: DeadlineKind, now: number = Date.now()): DeadlineLabel | null {
  const end = deadlineMs(until);
  if (!Number.isFinite(end)) return null;
  const left = end - now;
  if (left <= 0) return { text: kind === "offer" ? "Expired" : "Payment window closed", urgent: true, over: true };
  if (left < HOUR) return { text: kind === "offer" ? "Expires soon" : "Payment due soon", urgent: true, over: false };
  const hours = Math.floor(left / HOUR);
  const span = hours >= 48 ? `${Math.floor(hours / 24)} days` : `${hours}h`;
  return { text: kind === "offer" ? `Expires in ${span}` : `Pay within ${span}`, urgent: false, over: false };
}

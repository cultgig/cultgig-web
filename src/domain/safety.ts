/** Rules for reporting and blocking. Shared by the API, the demo backend and the report dialog. */

export const REPORT_TARGET_TYPES = ["profile", "gig", "message", "review", "user", "booking"] as const;
export const DAILY_REPORT_LIMIT = 10;
export const READ_ONLY_MESSAGE = "This conversation is read-only.";

/** Reasons the system files reports under. A person can't use one, or they could pose as the system. */
const RESERVED_REASONS: readonly string[] = ["tattoo_hygiene_review", "spam_identical_applications", "payment_diversion_detected"];

export function isReservedReportReason(reason: string): boolean {
  return RESERVED_REASONS.includes(reason.trim().toLowerCase());
}

/** Shown to the client, never the artist, beside a message the payment-diversion check flagged. Says nothing about intent. */
export const DIVERSION_WARNING = "Paying outside Cultgig means no refund protection and no dispute support.";
export const DIVERSION_FLAG = "payment_diversion";

export type ArtistSignalId = "new" | "slow" | "recent";
export interface ArtistSignal {
  id: ArtistSignalId;
  label: string;
}

export const RECENTLY_JOINED_DAYS = 30;
/** A median reply slower than a day. */
export const SLOW_REPLY_MINUTES = 1_440;

/**
 * Facts a client may want to weigh, worded as information and never as a warning. Built only from
 * numbers the public profile already shows.
 */
export function artistSignals(input: {
  completedBookings: number;
  medianReplyMinutes: number | null;
  publishedAt: Date | string | null;
  now?: Date;
}): ArtistSignal[] {
  const signals: ArtistSignal[] = [];
  if (!input.completedBookings) signals.push({ id: "new", label: "No completed bookings on Cultgig yet" });
  if (input.medianReplyMinutes !== null && input.medianReplyMinutes > SLOW_REPLY_MINUTES) {
    signals.push({ id: "slow", label: "Usually replies after a day or more" });
  }
  const joined = input.publishedAt ? new Date(input.publishedAt).valueOf() : Number.NaN;
  const now = (input.now ?? new Date()).valueOf();
  if (Number.isFinite(joined) && now - joined < RECENTLY_JOINED_DAYS * 86_400_000) {
    signals.push({ id: "recent", label: "Joined Cultgig in the last 30 days" });
  }
  return signals;
}

/** What a client reads before their first payment. One source for checkout and /safety. */
export const FIRST_BOOKING_GUIDE = [
  { title: "What Cultgig holds", body: "Your payment goes to Cultgig, not to the artist. We hold it until the event is done." },
  { title: "When the artist is paid", body: "After the event, once you confirm it went ahead or 48 hours pass without a problem report. The artist is paid from what we hold." },
  { title: "If the artist doesn't show", body: "Report a problem from the booking right away. You get a full refund of everything you paid, including the service fee." },
  { title: "If you cancel", body: "7 or more days before the event: the agreed amount back in full. 2 to 7 days: half. Under 2 days: none. The service fee isn't refunded when you cancel." },
] as const;

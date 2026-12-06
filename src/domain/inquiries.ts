export const INQUIRY_EXPIRY_DAYS = 7;
export const DAILY_INQUIRY_LIMIT = 5;
export const REPLY_SAMPLE_LIMIT = 20;

export const INQUIRY_DECLINE_REASONS = {
  date_unavailable: "I'm unavailable on this date",
  outside_service_area: "Outside my service area",
  budget_mismatch: "The budget isn't a fit",
  not_a_fit: "This event isn't the right fit",
  other: "Other",
} as const;

export const INQUIRY_DECLINE_REASON_KEYS = [
  "date_unavailable",
  "outside_service_area",
  "budget_mismatch",
  "not_a_fit",
  "other",
] as const;

export type InquiryDeclineReason = keyof typeof INQUIRY_DECLINE_REASONS;
export type InquiryReplySpeed = "within_1_hour" | "same_day" | "next_day";

export function recordReplySample(samples: readonly number[], replyMinutes: number): {
  samples: number[];
  medianReplyMinutes: number;
} {
  const next = [...samples.slice(-(REPLY_SAMPLE_LIMIT - 1)), Math.max(0, Math.round(replyMinutes))];
  const sorted = [...next].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2
    ? sorted[middle]!
    : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
  return { samples: next, medianReplyMinutes: median };
}

export function replySpeedLimitMinutes(speed: unknown): number | null {
  if (speed === "within_1_hour") return 60;
  if (speed === "same_day") return 1_440;
  if (speed === "next_day") return 2_880;
  return null;
}

export function isPastReplyTarget(createdAt: string, speed: unknown, now = new Date()): boolean {
  const limit = replySpeedLimitMinutes(speed);
  const created = new Date(createdAt);
  return limit !== null && Number.isFinite(created.valueOf())
    && now.valueOf() - created.valueOf() > limit * 60_000;
}

/** A direct inquiry as its sender sees it: the artist is a public card, never contact details. */
export interface ClientInquiry {
  id: string;
  conversationId: string;
  status: "open" | "declined" | "expired" | "offer_sent";
  eventTitle: string;
  eventDate: string;
  city: string;
  createdAt: string;
  expiresAt: string;
  artist: import("./artistSearch").ArtistCardDto;
}

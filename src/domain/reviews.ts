import { DomainError } from "./errors";
import { maskMessage } from "./masking";

export const REVIEW_TEXT_MAX = 1_000;
export const REPLY_TEXT_MAX = 600;
export const REPORT_REASON_MAX = 600;
export const REPLY_EDIT_HOURS = 24;
export const REVIEW_PAGE_SIZE = 10;

export type StoredReviewStatus = "visible" | "reported" | "hidden";

/** A reported review stays public, and keeps counting, until staff hide it. */
export const SHOWN_REVIEW_STATUSES = ["visible", "reported"] as const;

export interface RatingTotals {
  ratingAvg: number;
  ratingCount: number;
}

/** Ratings are whole numbers, so rounding `avg * count` recovers the exact sum and nothing drifts. */
const sumOf = ({ ratingAvg, ratingCount }: RatingTotals) => Math.round(ratingAvg * ratingCount);

export function addRating(totals: RatingTotals, rating: number): RatingTotals {
  const ratingCount = totals.ratingCount + 1;
  return { ratingCount, ratingAvg: (sumOf(totals) + rating) / ratingCount };
}

export function removeRating(totals: RatingTotals, rating: number): RatingTotals {
  const ratingCount = totals.ratingCount - 1;
  if (ratingCount <= 0) return { ratingAvg: 0, ratingCount: 0 };
  return { ratingCount, ratingAvg: (sumOf(totals) - rating) / ratingCount };
}

export function assertRating(rating: number): void {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new DomainError("invalid_input", "Choose a rating from 1 to 5 stars.");
  }
}

/** Reviews and replies are public plain text, so contact details are masked like chat. */
export function publicReviewText(text: string, max: number): { text: string; masked: boolean } {
  const trimmed = text.replace(/\u0000/g, "").trim();
  if (trimmed.length > max) {
    throw new DomainError("invalid_input", `Keep it to ${max.toLocaleString("en-IN")} characters or fewer.`);
  }
  // "Cash" and payment app names are ordinary words in a review; only contact details are hidden.
  const result = maskMessage(trimmed);
  const masked = result.flags.some((flag) => flag !== "payment_diversion");
  return { text: masked ? result.masked : trimmed, masked };
}

/** One reply per review. It can be edited for 24 hours after it was first posted. */
export function canWriteReply(repliedAt: Date | null | undefined, now: Date): boolean {
  if (!repliedAt) return true;
  return now.valueOf() - repliedAt.valueOf() < REPLY_EDIT_HOURS * 60 * 60 * 1_000;
}

import { DomainError } from "./errors";
import { formatPaise } from "./money";

export const MAX_DISPUTE_EVIDENCE = 5;

export type DisputeDecision =
  | { outcome: "release" }
  | { outcome: "refund" }
  | { outcome: "split"; refundPaise: number; artistPaise: number };

/** Razorpay's smallest refund (₹1), used for both halves of a split. */
const MIN_PAISE = 100;

/**
 * Check a staff decision against the money actually held. What neither side gets stays with
 * Cultgig.
 */
export function assertDisputeSplit(
  split: { refundPaise: number; artistPaise: number },
  held: { refundablePaise: number; artistPayoutPaise: number },
): void {
  const { refundPaise, artistPaise } = split;
  if (![refundPaise, artistPaise].every((value) => Number.isInteger(value) && value >= MIN_PAISE)) {
    throw new DomainError("invalid_input", "A split needs at least ₹1 for each side. Otherwise release or refund.");
  }
  if (artistPaise > held.artistPayoutPaise) {
    throw new DomainError("invalid_input", `The artist's share can't be more than ${formatPaise(held.artistPayoutPaise)}.`);
  }
  if (refundPaise + artistPaise > held.refundablePaise) {
    throw new DomainError("invalid_input", `The two amounts can't add up to more than ${formatPaise(held.refundablePaise)}.`);
  }
}

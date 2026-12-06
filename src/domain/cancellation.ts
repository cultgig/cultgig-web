import type { BookingFees } from "./fees";
import { DomainError } from "./errors";

export interface CancellationRefund {
  refundPaise: number;
  agreedRefundPaise: number;
  clientFeeRefundPaise: number;
  artistStrike: boolean;
}

export function computeRefund(params: {
  cancelledBy: "client" | "artist";
  eventStartsAt: Date | string;
  now: Date | string;
  fees: BookingFees;
}): CancellationRefund {
  const eventTime = new Date(params.eventStartsAt).getTime();
  const currentTime = new Date(params.now).getTime();
  if (!Number.isFinite(eventTime) || !Number.isFinite(currentTime)) {
    throw new DomainError("invalid_input", "Cancellation dates must be valid.");
  }

  const timeLeftMs = eventTime - currentTime;
  if (params.cancelledBy === "artist") {
    return {
      refundPaise: params.fees.clientTotalPaise,
      agreedRefundPaise: params.fees.agreedPaise,
      clientFeeRefundPaise: params.fees.clientFeePaise,
      artistStrike: true,
    };
  }

  const sevenDaysMs = 7 * 24 * 60 * 60 * 1_000;
  const twoDaysMs = 2 * 24 * 60 * 60 * 1_000;
  const agreedRefundPaise = timeLeftMs >= sevenDaysMs
    ? params.fees.agreedPaise
    : timeLeftMs >= twoDaysMs
      ? Math.floor(params.fees.agreedPaise / 2)
      : 0;

  return {
    refundPaise: agreedRefundPaise,
    agreedRefundPaise,
    clientFeeRefundPaise: 0,
    artistStrike: false,
  };
}

/** Three artist cancellations in 90 days pause the profile for a staff review. */
export const ARTIST_STRIKE_LIMIT = 3;
export const ARTIST_STRIKE_WINDOW_DAYS = 90;

export const ARTIST_CANCEL_WARNING = "Cancelling gives the client a full refund and adds a strike to your profile.";

/** A booking can be cancelled only before the work starts. */
export function assertCanCancel(booking: { status: string; eventStartsAt: Date | string }, now: Date): void {
  if (booking.status === "awaiting_payment") return;
  if (booking.status === "confirmed" && now.getTime() < new Date(booking.eventStartsAt).getTime()) return;
  throw new DomainError(
    "invalid_transition",
    "A booking can be cancelled only before the event starts. After that, raise a dispute.",
  );
}

/** One line for checkout. It mirrors `computeRefund`, which stays the rule that decides. */
export const CANCELLATION_SUMMARY =
  "Cancel 7 or more days before the event for a full refund of the agreed amount, 2 to 7 days for half, and under 2 days for none. The service fee isn't refunded if you cancel. If the artist cancels, you get everything back.";

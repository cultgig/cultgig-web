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

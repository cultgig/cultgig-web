import { DomainError } from "./errors";
import { MAX_AGREED_PAISE, MAX_DERIVED_PAISE } from "./money";

export const FEES = {
  clientFeeRate: 0.05,
  clientFeeMinPaise: 4_900,
  artistCommissionRate: 0.1,
} as const;

export const ADVANCE_PERCENT = 100;

export interface BookingFees {
  agreedPaise: number;
  clientFeePaise: number;
  clientTotalPaise: number;
  artistCommissionPaise: number;
  artistPayoutPaise: number;
  cultgigRevenuePaise: number;
}

export function computeBookingFees(agreedPaise: number): BookingFees {
  if (!Number.isInteger(agreedPaise) || agreedPaise <= 0 || agreedPaise > MAX_AGREED_PAISE) {
    throw new DomainError("invalid_input", "Enter an agreed amount from ₹0.01 to ₹1 crore.");
  }

  const clientFeePaise = Math.max(FEES.clientFeeMinPaise, Math.round(agreedPaise * FEES.clientFeeRate));
  const artistCommissionPaise = Math.round(agreedPaise * FEES.artistCommissionRate);
  const clientTotalPaise = agreedPaise + clientFeePaise;
  const artistPayoutPaise = agreedPaise - artistCommissionPaise;
  const cultgigRevenuePaise = clientFeePaise + artistCommissionPaise;

  if (
    clientTotalPaise > MAX_DERIVED_PAISE ||
    artistPayoutPaise < 0 ||
    clientTotalPaise !== artistPayoutPaise + cultgigRevenuePaise
  ) {
    throw new DomainError("invalid_input", "The booking amount is outside the supported range.");
  }

  return {
    agreedPaise,
    clientFeePaise,
    clientTotalPaise,
    artistCommissionPaise,
    artistPayoutPaise,
    cultgigRevenuePaise,
  };
}

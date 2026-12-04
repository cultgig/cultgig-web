import type { BookingLifecycleStatus, PaymentStatus } from "../types/marketplace";
import { DomainError } from "./errors";
import { computeBookingFees } from "./fees";

/** Payment rules. Every amount is an integer number of paise. */

/** True when `at` is later than the payment deadline. */
export function isPaymentWindowOver(awaitingPaymentUntil: Date | string | null, at: Date): boolean {
  return awaitingPaymentUntil !== null && at.getTime() > new Date(awaitingPaymentUntil).getTime();
}

export function assertPayable(
  booking: { status: BookingLifecycleStatus; awaitingPaymentUntil: Date | string | null },
  now: Date,
): void {
  if (booking.status !== "awaiting_payment") {
    throw new DomainError("conflict", "This booking isn't waiting for a payment.");
  }
  if (isPaymentWindowOver(booking.awaitingPaymentUntil, now)) {
    throw new DomainError("conflict", "The payment window for this booking has ended.");
  }
}

/** What the client should pay, or null when the stored fees don't match the agreed amount. */
export function chargeablePaise(agreedPaise: number, snapshotClientTotalPaise: number): number | null {
  const { clientTotalPaise } = computeBookingFees(agreedPaise);
  return clientTotalPaise === snapshotClientTotalPaise ? clientTotalPaise : null;
}

export type CaptureDecision =
  | { action: "confirm" }
  | { action: "refund"; reason: string }
  /** Don't confirm and don't move money: a person has to look. */
  | { action: "flag"; reason: string };

/** What to do with money the payment provider says it has captured. */
export function decideCapturedPayment(input: {
  amountPaise: number;
  currency: string;
  expectedPaise: number;
  bookingStatus: BookingLifecycleStatus;
  awaitingPaymentUntil: Date | string | null;
  /** When the client paid, not when we heard about it. */
  paidAt: Date;
}): CaptureDecision {
  if (input.currency !== "INR" || input.amountPaise !== input.expectedPaise) {
    return { action: "flag", reason: "The captured amount or currency doesn't match the order." };
  }
  if (input.bookingStatus === "awaiting_payment") {
    return isPaymentWindowOver(input.awaitingPaymentUntil, input.paidAt)
      ? { action: "refund", reason: "The payment arrived after the payment window ended." }
      : { action: "confirm" };
  }
  return input.bookingStatus === "cancelled"
    ? { action: "refund", reason: "The booking was cancelled before the payment arrived." }
    : { action: "refund", reason: "This booking had already been settled." };
}

/** The payment chip an artist sees on a booking. */
export function artistPaymentLabel(paymentStatus: PaymentStatus, bookingStatus: BookingLifecycleStatus): string {
  switch (paymentStatus) {
    case "paid":
      return ["confirmed", "in_progress", "completion_pending", "disputed"].includes(bookingStatus)
        ? "Client has paid — booking confirmed"
        : "Client has paid";
    case "pending":
      return bookingStatus === "awaiting_payment" ? "Client has started paying" : "Payment not completed";
    case "failed":
      return "Client's payment didn't go through";
    case "refund_pending":
      return "Client is being refunded";
    case "refunded":
      return "Client has been refunded";
    case "not_collected_demo":
      return "No payment collected (demo)";
    default:
      return "Client hasn't paid yet";
  }
}

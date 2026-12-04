import { describe, expect, it } from "vitest";
import { artistPaymentLabel, assertPayable, chargeablePaise, decideCapturedPayment } from "./payments";

const DEADLINE = new Date("2030-01-10T12:00:00.000Z");
const before = new Date(DEADLINE.getTime() - 1_000);
const after = new Date(DEADLINE.getTime() + 1_000);

describe("assertPayable", () => {
  it("allows an awaiting booking up to its deadline", () => {
    expect(() => assertPayable({ status: "awaiting_payment", awaitingPaymentUntil: DEADLINE }, before)).not.toThrow();
    expect(() => assertPayable({ status: "awaiting_payment", awaitingPaymentUntil: DEADLINE }, DEADLINE)).not.toThrow();
  });

  it("refuses an expired or non-awaiting booking", () => {
    expect(() => assertPayable({ status: "awaiting_payment", awaitingPaymentUntil: DEADLINE }, after)).toThrow(/window/);
    expect(() => assertPayable({ status: "confirmed", awaitingPaymentUntil: DEADLINE }, before)).toThrow(/isn't waiting/);
  });
});

describe("chargeablePaise", () => {
  it("returns the client total only when the stored fees still add up", () => {
    // ₹2,000 agreed + 5% client fee (₹100).
    expect(chargeablePaise(200_000, 210_000)).toBe(210_000);
    expect(chargeablePaise(200_000, 200_000)).toBeNull();
  });
});

describe("decideCapturedPayment", () => {
  const base = {
    amountPaise: 210_000,
    currency: "INR",
    expectedPaise: 210_000,
    bookingStatus: "awaiting_payment" as const,
    awaitingPaymentUntil: DEADLINE,
    paidAt: before,
  };

  it("confirms a matching payment made in time", () => {
    expect(decideCapturedPayment(base)).toEqual({ action: "confirm" });
  });

  it("flags a wrong amount or currency, whatever the booking status", () => {
    expect(decideCapturedPayment({ ...base, amountPaise: 209_999 }).action).toBe("flag");
    expect(decideCapturedPayment({ ...base, currency: "USD" }).action).toBe("flag");
    expect(decideCapturedPayment({ ...base, amountPaise: 1, bookingStatus: "cancelled" }).action).toBe("flag");
  });

  it("refunds a payment that is late or no longer wanted", () => {
    expect(decideCapturedPayment({ ...base, paidAt: after }).action).toBe("refund");
    expect(decideCapturedPayment({ ...base, bookingStatus: "cancelled" }).action).toBe("refund");
    expect(decideCapturedPayment({ ...base, bookingStatus: "confirmed" }).action).toBe("refund");
  });
});

describe("artistPaymentLabel", () => {
  it("says the booking is confirmed once the client has paid", () => {
    expect(artistPaymentLabel("paid", "confirmed")).toBe("Client has paid — booking confirmed");
    expect(artistPaymentLabel("paid", "completed")).toBe("Client has paid");
    expect(artistPaymentLabel("provider_unavailable", "awaiting_payment")).toBe("Client hasn't paid yet");
  });
});

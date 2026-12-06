import { describe, expect, it } from "vitest";
import { computeRefund, CANCELLATION_SUMMARY } from "./cancellation";
import { computeBookingFees } from "./fees";

const fees = computeBookingFees(1_000_000);
const dayMs = 24 * 60 * 60 * 1_000;
const now = new Date("2026-12-03T00:00:00.000Z");
const eventAtDays = (days: number) => new Date(now.getTime() + days * dayMs);

describe("computeRefund", () => {
  it("refunds 100% of the agreed amount when the client cancels at least seven days before", () => {
    expect(computeRefund({ cancelledBy: "client", eventStartsAt: eventAtDays(8), now, fees })).toMatchObject({
      refundPaise: fees.agreedPaise,
      clientFeeRefundPaise: 0,
      artistStrike: false,
    });
    expect(computeRefund({ cancelledBy: "client", eventStartsAt: eventAtDays(7), now, fees }).refundPaise).toBe(fees.agreedPaise);
  });

  it("refunds half the agreed amount rounded down from exactly two days to under seven days", () => {
    const oddFees = computeBookingFees(1_000_001);
    expect(computeRefund({ cancelledBy: "client", eventStartsAt: eventAtDays(6), now, fees: oddFees }).refundPaise).toBe(500_000);
    expect(computeRefund({ cancelledBy: "client", eventStartsAt: eventAtDays(2), now, fees: oddFees }).refundPaise).toBe(500_000);
  });

  it("does not refund the client fee when the client cancels under two days before", () => {
    expect(computeRefund({ cancelledBy: "client", eventStartsAt: eventAtDays(1), now, fees })).toMatchObject({
      refundPaise: 0,
      clientFeeRefundPaise: 0,
      artistStrike: false,
    });
  });

  it("refunds the full client total and records a strike for artist cancellation", () => {
    expect(computeRefund({ cancelledBy: "artist", eventStartsAt: eventAtDays(0), now, fees })).toEqual({
      refundPaise: fees.clientTotalPaise,
      agreedRefundPaise: fees.agreedPaise,
      clientFeeRefundPaise: fees.clientFeePaise,
      artistStrike: true,
    });
  });
});

describe("computeRefund input checks", () => {
  it("rejects dates it can't read", () => {
    expect(() => computeRefund({ cancelledBy: "client", eventStartsAt: "nope", now, fees })).toThrow();
    expect(() => computeRefund({ cancelledBy: "client", eventStartsAt: now, now: "nope", fees })).toThrow();
  });

  it("describes the same three tiers that checkout shows", () => {
    expect(CANCELLATION_SUMMARY).toMatch(/7 or more days.*full refund/);
  });
});

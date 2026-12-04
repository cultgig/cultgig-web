import { describe, expect, it } from "vitest";
import { computeBookingFees, FEES } from "./fees";
import { MAX_AGREED_PAISE, MAX_DERIVED_PAISE } from "./money";

describe("computeBookingFees", () => {
  it("rejects zero, fractional, negative and over-limit amounts", () => {
    for (const amount of [0, -1, 1.5, MAX_AGREED_PAISE + 1]) {
      expect(() => computeBookingFees(amount)).toThrow();
    }
  });

  it("applies the minimum client fee and preserves the total split", () => {
    const fees = computeBookingFees(1_000);

    expect(fees.clientFeePaise).toBe(FEES.clientFeeMinPaise);
    expect(fees.clientTotalPaise).toBe(fees.artistPayoutPaise + fees.cultgigRevenuePaise);
  });

  it("rounds rate calculations to integer paise", () => {
    const fees = computeBookingFees(98_090);

    expect(fees.clientFeePaise).toBe(4_905);
    expect(fees.artistCommissionPaise).toBe(9_809);
    expect(Number.isInteger(fees.clientTotalPaise)).toBe(true);
    expect(Number.isInteger(fees.artistPayoutPaise)).toBe(true);
  });

  it("accepts ₹1 crore and rejects one paise over", () => {
    const fees = computeBookingFees(MAX_AGREED_PAISE);

    expect(fees.clientTotalPaise).toBe(1_050_000_000);
    expect(fees.clientTotalPaise).toBeLessThanOrEqual(MAX_DERIVED_PAISE);
    expect(() => computeBookingFees(MAX_AGREED_PAISE + 1)).toThrow();
  });
});

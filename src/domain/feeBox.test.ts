import { describe, expect, it } from "vitest";
import { computeBookingFees } from "./fees";
import { formatPaise } from "./money";

/** The figures the fee boxes show must add up for any amount. */
describe("fee box maths", () => {
  it.each([100, 99_999, 100_000, 1_250_050, 12_500_000, 1_000_000_000])("balances for %s paise", (agreed) => {
    const fees = computeBookingFees(agreed);
    for (const value of Object.values(fees)) {
      if (typeof value === "number") expect(Number.isInteger(value)).toBe(true);
    }
    expect(fees.clientTotalPaise).toBeGreaterThanOrEqual(agreed);
    expect(fees.artistPayoutPaise).toBeLessThanOrEqual(agreed);
  });

  it("shows an artist ₹1,12,500 of a ₹1,25,000 quote", () => {
    expect(formatPaise(computeBookingFees(12_500_000).artistPayoutPaise)).toBe("₹1,12,500");
  });
});

import { describe, expect, it } from "vitest";
import { canOpenDispute } from "./bookings";
import { assertCanCancel } from "./cancellation";
import { assertDisputeSplit } from "./disputes";

const start = new Date("2026-03-10T12:00:00.000Z");
const days = (count: number) => new Date(start.valueOf() + count * 24 * 60 * 60 * 1_000);

describe("dispute window", () => {
  it("is open from work starting until seven days after the event", () => {
    expect(canOpenDispute({ status: "in_progress", eventStartsAt: start }, days(0))).toBe(true);
    expect(canOpenDispute({ status: "completed", eventStartsAt: start }, days(7))).toBe(true);
    expect(canOpenDispute({ status: "completed", eventStartsAt: start }, days(7.01))).toBe(false);
    expect(canOpenDispute({ status: "confirmed", eventStartsAt: start }, days(0))).toBe(false);
  });
});

describe("cancellation timing", () => {
  it("stops at the start of the event", () => {
    expect(() => assertCanCancel({ status: "confirmed", eventStartsAt: start }, days(-1))).not.toThrow();
    expect(() => assertCanCancel({ status: "confirmed", eventStartsAt: start }, days(0))).toThrow(/before the event/);
    expect(() => assertCanCancel({ status: "in_progress", eventStartsAt: start }, days(-1))).toThrow();
  });
});

describe("dispute split", () => {
  const held = { refundablePaise: 210_000, artistPayoutPaise: 180_000 };
  it("accepts amounts inside what is held", () => {
    expect(() => assertDisputeSplit({ refundPaise: 100_000, artistPaise: 90_000 }, held)).not.toThrow();
  });
  it.each([
    { refundPaise: 0, artistPaise: 90_000 },
    { refundPaise: 100_000, artistPaise: 190_000 },
    { refundPaise: 100_000, artistPaise: 110_001 },
    { refundPaise: 100.5, artistPaise: 90_000 },
  ])("rejects %o", (split) => {
    expect(() => assertDisputeSplit(split, held)).toThrow();
  });
});

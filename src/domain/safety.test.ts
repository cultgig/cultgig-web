import { describe, expect, it } from "vitest";
import { dailyApplicationLimit, normaliseCoverNote } from "./applications";
import { artistSignals, isReservedReportReason, RECENTLY_JOINED_DAYS } from "./safety";

describe("safety rules", () => {
  it("limits accounts younger than a day to five applications", () => {
    const now = new Date("2026-12-05T12:00:00Z");
    expect(dailyApplicationLimit(new Date("2026-12-04T12:00:01Z"), now)).toBe(5);
    expect(dailyApplicationLimit(new Date("2026-12-04T12:00:00Z"), now)).toBe(15);
  });

  it("treats notes that differ only in case, spacing or punctuation as the same text", () => {
    expect(normaliseCoverNote("Hi!  I'd LOVE to play.\n")).toBe(normaliseCoverNote("hi id love to play"));
    expect(normaliseCoverNote("मैं गाता हूँ")).not.toBe(normaliseCoverNote("मैं नाचता हूँ"));
  });

  it("keeps system report reasons out of people's reach", () => {
    expect(isReservedReportReason(" Tattoo_Hygiene_Review ")).toBe(true);
    expect(isReservedReportReason("Spam or scam")).toBe(false);
  });
});

describe("artist signals edge cases", () => {
  const now = new Date("2026-12-06T00:00:00.000Z");
  const day = 86_400_000;

  it("treats a joining date exactly at the cut-off as no longer recent, and bad dates as unknown", () => {
    const cutoff = new Date(now.valueOf() - RECENTLY_JOINED_DAYS * day);
    expect(artistSignals({ completedBookings: 1, medianReplyMinutes: 10, publishedAt: cutoff, now })).toEqual([]);
    expect(artistSignals({ completedBookings: 1, medianReplyMinutes: 10, publishedAt: new Date(cutoff.valueOf() + 1), now }).map((s) => s.id)).toEqual(["recent"]);
    expect(artistSignals({ completedBookings: 1, medianReplyMinutes: 10, publishedAt: "not a date", now })).toEqual([]);
  });

  it("calls a median of exactly a day normal, not slow", () => {
    expect(artistSignals({ completedBookings: 1, medianReplyMinutes: 1_440, publishedAt: null, now })).toEqual([]);
    expect(artistSignals({ completedBookings: 1, medianReplyMinutes: 1_441, publishedAt: null, now }).map((s) => s.id)).toEqual(["slow"]);
  });

  it("uses the current time when none is given", () => {
    expect(artistSignals({ completedBookings: 1, medianReplyMinutes: null, publishedAt: new Date() }).map((s) => s.id)).toEqual(["recent"]);
  });

  it("won't let a person file under the diversion reason the system uses", () => {
    expect(isReservedReportReason(" Payment_Diversion_Detected ")).toBe(true);
  });
});

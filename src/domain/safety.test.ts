import { describe, expect, it } from "vitest";
import { dailyApplicationLimit, normaliseCoverNote } from "./applications";
import { isReservedReportReason } from "./safety";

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

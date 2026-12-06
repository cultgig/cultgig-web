import { describe, expect, it } from "vitest";
import { isPastReplyTarget, recordReplySample, replySpeedLimitMinutes } from "./inquiries";

describe("inquiry response statistics", () => {
  it("keeps the latest 20 samples and calculates an even-count median", () => {
    const result = recordReplySample(Array.from({ length: 20 }, (_, index) => index + 1), 100);
    expect(result.samples).toHaveLength(20);
    expect(result.samples[0]).toBe(2);
    expect(result.samples.at(-1)).toBe(100);
    expect(result.medianReplyMinutes).toBe(12);
  });

  it("uses the chosen reply-speed target for inbox nudges", () => {
    const createdAt = "2026-12-01T10:00:00.000Z";
    expect(isPastReplyTarget(createdAt, "within_1_hour", new Date("2026-12-01T11:01:00.000Z"))).toBe(true);
    expect(isPastReplyTarget(createdAt, "same_day", new Date("2026-12-01T11:01:00.000Z"))).toBe(false);
    expect(isPastReplyTarget(createdAt, "unknown", new Date("2026-12-10T11:01:00.000Z"))).toBe(false);
  });
});

describe("reply speed limits", () => {
  it("maps each promise to minutes and leaves unknown ones open", () => {
    expect(replySpeedLimitMinutes("within_1_hour")).toBe(60);
    expect(replySpeedLimitMinutes("same_day")).toBe(1_440);
    expect(replySpeedLimitMinutes("next_day")).toBe(2_880);
    expect(replySpeedLimitMinutes("whenever")).toBeNull();
  });

  it("is never past target for an unknown promise or an unreadable date", () => {
    const now = new Date("2026-12-06T00:00:00.000Z");
    expect(isPastReplyTarget("2026-01-01T00:00:00.000Z", "whenever", now)).toBe(false);
    expect(isPastReplyTarget("not a date", "same_day", now)).toBe(false);
  });
});

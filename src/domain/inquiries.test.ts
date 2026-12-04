import { describe, expect, it } from "vitest";
import { isPastReplyTarget, recordReplySample } from "./inquiries";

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

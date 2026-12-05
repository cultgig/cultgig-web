import { describe, expect, it } from "vitest";
import { addRating, canWriteReply, publicReviewText, removeRating, type RatingTotals } from "./reviews";

describe("rating totals", () => {
  it("stays exact over many adds and removes", () => {
    const ratings = [5, 4, 4, 1, 3, 5, 2, 5, 5, 4, 3, 1, 1];
    let totals: RatingTotals = { ratingAvg: 0, ratingCount: 0 };
    for (const rating of ratings) totals = addRating(totals, rating);
    expect(totals).toEqual({ ratingAvg: 43 / 13, ratingCount: 13 });
    for (const rating of ratings.slice(1)) totals = removeRating(totals, rating);
    expect(totals).toEqual({ ratingAvg: 5, ratingCount: 1 });
    expect(removeRating(totals, 5)).toEqual({ ratingAvg: 0, ratingCount: 0 });
  });
});

describe("review text", () => {
  it("hides contact details", () => {
    expect(publicReviewText("Great. Call 98765 43210", 1_000)).toEqual({ text: "••••", masked: true });
  });

  it("keeps ordinary words that chat treats as payment diversion", () => {
    expect(publicReviewText("  Worth the cash. Paid in the app.  ", 1_000)).toEqual({ text: "Worth the cash. Paid in the app.", masked: false });
  });
});

describe("replies", () => {
  const repliedAt = new Date("2026-03-01T10:00:00.000Z");

  it("can be edited for under 24 hours", () => {
    expect(canWriteReply(null, repliedAt)).toBe(true);
    expect(canWriteReply(repliedAt, new Date("2026-03-02T09:59:59.000Z"))).toBe(true);
    expect(canWriteReply(repliedAt, new Date("2026-03-02T10:00:00.000Z"))).toBe(false);
  });
});

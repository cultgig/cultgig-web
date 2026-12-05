import { describe, expect, it } from "vitest";
import { DomainError, isDomainError, toUserMessage } from "./errors";
import { cloudinaryVideoPosterUrl, mediaUrl, resizedImageUrl } from "./mediaUrl";
import { notificationMilestone } from "./milestones";
import { formatInr, formatPaise, isValidPaise, paiseToRupees, rupeesToPaise } from "./money";
import { artistPaymentLabel } from "./payments";
import { addRating, assertRating, canWriteReply, publicReviewText, removeRating } from "./reviews";

describe("money", () => {
  it("converts between rupees and paise and refuses non-numbers", () => {
    expect(rupeesToPaise(199.99)).toBe(19_999);
    expect(paiseToRupees(19_999)).toBe(199.99);
    expect(() => rupeesToPaise(Number.NaN)).toThrow(RangeError);
    expect(isValidPaise(1)).toBe(true);
    for (const value of [0, -1, 1.5, "1", null]) expect(isValidPaise(value)).toBe(false);
  });

  it("formats with Indian grouping, showing paise only when there are some", () => {
    expect(formatInr(1_00_000)).toBe("₹1,00,000");
    expect(formatPaise(1_00_00_000)).toBe("₹1,00,000");
    expect(formatPaise(150_050)).toBe("₹1,500.50");
  });
});

describe("errors", () => {
  it("shows only domain messages to people", () => {
    expect(toUserMessage(new DomainError("conflict", "Already booked."))).toBe("Already booked.");
    expect(toUserMessage(new Error("ECONNRESET 10.0.0.1"))).toBe("Something went wrong. Please try again.");
    expect(toUserMessage(null, "Try later.")).toBe("Try later.");
    expect(isDomainError(new Error("x"))).toBe(false);
  });
});

describe("media addresses", () => {
  it("builds delivery URLs and refuses anything unexpected", () => {
    expect(mediaUrl("a/b c", { kind: "image", w: 320 }, "demo")).toBe("https://res.cloudinary.com/demo/image/upload/f_auto,q_auto,w_320/a/b%20c");
    expect(mediaUrl("clip", { kind: "video", format: "mp4" }, "demo")).toBe("https://res.cloudinary.com/demo/video/upload/clip.mp4");
    expect(() => mediaUrl("a", { kind: "image", w: 500 as never }, "demo")).toThrow("width");
    expect(() => mediaUrl("a", { kind: "image" }, "bad/name")).toThrow("cloud name");
    expect(() => mediaUrl("../a", { kind: "image" }, "demo")).toThrow("public ID");
    expect(() => mediaUrl("a", { kind: "image", format: "png" }, "demo")).toThrow("automatically");
    expect(() => mediaUrl("a", { kind: "video", format: "exe" }, "demo")).toThrow("format");
    expect(() => cloudinaryVideoPosterUrl("a", "")).toThrow("cloud name");
  });

  it("asks for the smallest width that covers the space, and leaves other URLs alone", () => {
    const url = mediaUrl("a", { kind: "image" }, "demo");
    expect(resizedImageUrl(url, 300)).toContain("w_320/");
    expect(resizedImageUrl(url, 5_000)).toContain("w_1080/");
    expect(resizedImageUrl("https://example.com/a.jpg", 300)).toBe("https://example.com/a.jpg");
  });
});

describe("notification milestones", () => {
  it("marks only the three moments that happen elsewhere", () => {
    expect(notificationMilestone("booking_confirmed")).toBe("booking_confirmed");
    expect(notificationMilestone("review_received")).toBe("review_received");
    expect(notificationMilestone("payout_paid")).toBe("payout_received");
    expect(notificationMilestone("payout_released")).toBeUndefined();
    expect(notificationMilestone("message")).toBeUndefined();
  });
});

describe("what the artist reads about payment", () => {
  it.each([
    ["paid", "confirmed", "Client has paid — booking confirmed"],
    ["paid", "completed", "Client has paid"],
    ["pending", "awaiting_payment", "Client has started paying"],
    ["pending", "cancelled", "Payment not completed"],
    ["failed", "awaiting_payment", "Client's payment didn't go through"],
    ["refund_pending", "cancelled", "Client is being refunded"],
    ["refunded", "cancelled", "Client has been refunded"],
    ["not_collected_demo", "confirmed", "No payment collected (demo)"],
    ["provider_unavailable", "awaiting_payment", "Client hasn't paid yet"],
  ] as const)("%s on a %s booking", (payment, booking, label) => {
    expect(artistPaymentLabel(payment, booking)).toBe(label);
  });
});

describe("review rules", () => {
  it("keeps the average exact as ratings come and go", () => {
    const one = addRating({ ratingAvg: 0, ratingCount: 0 }, 5);
    const two = addRating(one, 4);
    expect(two).toEqual({ ratingAvg: 4.5, ratingCount: 2 });
    expect(removeRating(two, 5)).toEqual({ ratingAvg: 4, ratingCount: 1 });
    expect(removeRating(one, 5)).toEqual({ ratingAvg: 0, ratingCount: 0 });
  });

  it("accepts whole stars from 1 to 5", () => {
    for (const rating of [0, 6, 4.5]) expect(() => assertRating(rating)).toThrow("1 to 5");
    expect(() => assertRating(1)).not.toThrow();
  });

  it("masks contact details, leaves ordinary words, and limits length", () => {
    expect(publicReviewText("Paid in cash, lovely set", 100)).toEqual({ text: "Paid in cash, lovely set", masked: false });
    expect(publicReviewText("Call 98765 43210", 100).text).not.toContain("98765");
    expect(() => publicReviewText("x".repeat(101), 100)).toThrow("100 characters");
  });

  it("lets a reply be edited for 24 hours", () => {
    const now = new Date("2026-12-05T10:00:00Z");
    expect(canWriteReply(null, now)).toBe(true);
    expect(canWriteReply(new Date(now.valueOf() - 23 * 3_600_000), now)).toBe(true);
    expect(canWriteReply(new Date(now.valueOf() - 24 * 3_600_000), now)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { findContactDetails, maskPreBookingMessage } from "./masking";

describe("findContactDetails", () => {
  it.each([
    ["phone", "Call me on 9876543210 any time"],
    ["phone", "Ping +91 98765-43210"],
    ["phone", "98 76 54 32 10 is my number"],
    ["phone", "nine eight seven six five four three two one zero"],
    ["phone", "९८७६५४३२१०"],
    ["phone", "Office: 022 23456789"],
    ["email", "Write to riya.sharma@gmail.com"],
    ["email", "riya at gmail dot com"],
    ["link", "See https://example.org/reel"],
    ["link", "My work is on www.riyamusic.in"],
    ["link", "instagram.com/riyamusic"],
    ["link", "youtu.be/abc123"],
    ["link", "riyamusic dot com"],
    ["upi", "Pay riya@okaxis"],
    ["handle", "Find me @riya_music"],
  ] as const)("finds a %s in %j", (kind, text) => {
    expect(findContactDetails(text)).toContain(kind);
  });

  describe("maskPreBookingMessage", () => {
    it("replaces a message containing contact information before it is stored or delivered", () => {
      const result = maskPreBookingMessage("Call me at +91 9876543210 about the event.");
      expect(result.masked).toBe(true);
      expect(result.reasons).toContain("phone");
      expect(result.body).not.toContain("9876543210");
      expect(result.body).toContain("hidden");
    });

    it("preserves messages with no contact details", () => {
      expect(maskPreBookingMessage("We need a two-hour acoustic set.")).toEqual({
        body: "We need a two-hour acoustic set.",
        masked: false,
        reasons: [],
      });
    });
  });

  it.each([
    "I played a similar wedding for 500 guests in 2025 and can bring my own PA.",
    "My usual rate is ₹25,000 to ₹40,000 for 2-3 hours, 7:00 PM to 10:00 PM.",
    "I have done this since 2019.In May I toured with a 5-piece band, e.g. at sangeets.",
    "Available on 15-01-2027 and 16/01/2027. One or two sets, at your venue.",
    "Setup starts @ 6pm, I look at the venue first.",
  ])("leaves ordinary notes alone: %j", (text) => {
    expect(findContactDetails(text)).toEqual([]);
  });
});

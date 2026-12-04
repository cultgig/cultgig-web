import { describe, expect, it } from "vitest";
import { CHAT_MASK_REPLACEMENT, findContactDetails, maskMessage, maskPreBookingMessage } from "./masking";

const CONTACT_CASES = [
  ["phone", "Call me on 9876543210 any time"],
  ["phone", "Call 98765 43210"],
  ["phone", "Call 98765-43210"],
  ["phone", "Call 98765.43210"],
  ["phone", "Phone: +91 98765 43210"],
  ["phone", "Phone: 91-98765-43210"],
  ["phone", "Phone: 0091 9876543210"],
  ["phone", "Phone: 0 98765 43210"],
  ["phone", "nine eight seven six five four three two one zero"],
  ["phone", "nine8 seven6 five4 three2 one0"],
  ["phone", "Number is ९८७६५४३२१०"],
  ["phone", "nau aath saat chhe paanch char teen do ek shunya"],
  ["phone", "987 (654) 3210"],
  ["phone", "Text me: 987_654_3210"],
  ["phone", "My number is +91 (987) 654-3210"],
  ["email", "Email artist@example.com"],
  ["email", "Write to riya.sharma@gmail.com"],
  ["email", "riya at gmail dot com"],
  ["email", "name at example dot org"],
  ["email", "mail: gigs.team@music.co.in"],
  ["email", "Contact me at bookings+live@events.net"],
  ["email", "support at cultgig dot in"],
  ["url", "See https://example.org/reel"],
  ["url", "See http://example.com"],
  ["url", "My work is on www.riyamusic.in"],
  ["url", "Visit riyamusic.in"],
  ["url", "Follow my page at artist.example.com"],
  ["url", "Open youtube.com/@artist"],
  ["url", "Portfolio: riyamusic dot com"],
  ["url", "Watch it at my-site dot in"],
  ["social", "DM me on Instagram"],
  ["social", "Message me on insta"],
  ["social", "Reach me on ig"],
  ["social", "WhatsApp me for details"],
  ["social", "Text me on wa.me"],
  ["social", "Contact me via Telegram"],
  ["social", "Find me on t.me"],
  ["social", "My IG handle is @riya_music"],
  ["social", "Use @rohan.live to reach me"],
  ["upi", "Pay riya@okaxis"],
  ["upi", "Send it to artist@ybl"],
  ["upi", "UPI id: performer@icici"],
  ["upi", "Payment handle is gig.host@hdfcbank"],
  ["upi", "Use rohan@paytm"],
  ["payment_diversion", "Please pay me directly"],
  ["payment_diversion", "I use GPay"],
  ["payment_diversion", "You can use Google Pay"],
  ["payment_diversion", "PhonePe works for me"],
  ["payment_diversion", "Send payment on Paytm"],
  ["payment_diversion", "Cash is fine"],
  ["payment_diversion", "Let's handle payment outside the app"],
  ["payment_diversion", "Pay me outside Cultgig"],
  ["payment_diversion", "Take the payment offline"],
] as const;

const SAFE_CASES = [
  "My usual rate is ₹25,000 to ₹40,000 for 2-3 hours.",
  "The budget is ₹ 9876543210 for the production.",
  "Rate: Rs. 98765 43210 per full-day event.",
  "I played a wedding for 500 guests in 2025.",
  "Available on 15-01-2027 and 16/01/2027.",
  "The event is on 2026-12-04.",
  "Call time is 7:30 PM, wrap at 10:00 PM.",
  "I have done this since 2019.",
  "There are 6 artists and 12 songs.",
  "I offer one to three sets per evening.",
  "My team has three artists and two assistants.",
  "Setup starts @ 6pm.",
  "I use Instagram for inspiration, not client contact.",
  "Our brand's Instagram campaign begins next week.",
  "Telegram is the name of the event theme.",
  "The client asked for WhatsApp-style invitation artwork.",
  "The singer's stage name is Echo.",
  "The venue has an Instagram wall installation.",
  "Please share your event schedule in this chat.",
  "We can discuss the budget here.",
  "The event page uses an internal-label as its reference.",
  "January 2027, 4 performances, 2 hours each.",
  "Deposit ₹9,876,543,210 is a budget example.",
  "I need 10 artists for 20 songs.",
  "Date options: 06.12.2026 or 07.12.2026.",
  "The artist is 29 years old and has 8 years of experience.",
  "We're performing for 90 minutes.",
  "I prefer online payment through Cultgig.",
  "The event has a cash prize for the winning dance group.",
  "Our set list has nine songs, eight transitions and seven cues.",
] as const;

describe("chat message masking", () => {
  it.each(CONTACT_CASES)("flags and replaces %s contact/diversion input: %j", (flag, text) => {
    const result = maskMessage(text);
    expect(result.flags).toContain(flag);
    expect(result.masked).toBe(CHAT_MASK_REPLACEMENT);
  });

  it.each(SAFE_CASES)("does not mask ordinary event details: %j", (text) => {
    expect(maskMessage(text)).toEqual({ masked: text, flags: [] });
  });

  it("allows phone and email after confirmation but still flags diversion and handles", () => {
    expect(maskMessage("Call 9876543210 or mail me@example.com", { contactsUnlocked: true })).toEqual({
      masked: "Call 9876543210 or mail me@example.com",
      flags: [],
    });
    expect(maskMessage("Pay me directly", { contactsUnlocked: true }).flags).toContain("payment_diversion");
    expect(maskMessage("Message me on Instagram", { contactsUnlocked: true }).flags).toContain("social");
    expect(maskMessage("Email me at riya at gmail dot com", { contactsUnlocked: true }).flags).toEqual([]);
  });
});

describe("legacy contact checks", () => {
  it("keeps inquiry masking compatible while chat uses a compact replacement", () => {
    const result = maskPreBookingMessage("Call me at +91 9876543210 about the event.");
    expect(result.masked).toBe(true);
    expect(result.reasons).toContain("phone");
    expect(result.body).toBe("[Contact details hidden until booking confirmation]");
    expect(maskMessage("Call me at +91 9876543210").masked).toBe(CHAT_MASK_REPLACEMENT);
  });

  it("detects contact details in application notes", () => {
    expect(findContactDetails("Find me @riya_music")).toContain("handle");
    expect(findContactDetails("My portfolio is artist.example.com")).toContain("link");
    expect(findContactDetails("Rate ₹25,000 for a 2026 event")).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import {
  isPayoutReleaseDue,
  istMonthStart,
  maskPayoutMethod,
  normalisePayoutMethod,
  normaliseUtr,
  summariseEarnings,
  toCsv,
} from "./payouts";

const completedAt = new Date("2026-03-10T10:00:00.000Z");
const after = (hours: number) => new Date(completedAt.valueOf() + hours * 60 * 60 * 1_000);

describe("payout release timing", () => {
  it("waits for completion and the 24 hour hold", () => {
    expect(isPayoutReleaseDue({ completedAt: null, disputeOpen: false, now: after(100) })).toBe(false);
    expect(isPayoutReleaseDue({ completedAt, disputeOpen: false, now: after(23.99) })).toBe(false);
    expect(isPayoutReleaseDue({ completedAt, disputeOpen: false, now: after(24) })).toBe(true);
  });

  it("is blocked while a dispute is open", () => {
    expect(isPayoutReleaseDue({ completedAt, disputeOpen: true, now: after(1_000) })).toBe(false);
  });
});

describe("payout methods", () => {
  it("tidies a UPI id and masks everything before the @", () => {
    const method = normalisePayoutMethod({ kind: "upi", upiId: "  Meera.Live@OKAXIS " });
    expect(method).toEqual({ kind: "upi", upiId: "meera.live@okaxis" });
    expect(maskPayoutMethod(method)).toBe("••••@okaxis");
  });

  it("keeps only the last four digits of a bank account", () => {
    const method = normalisePayoutMethod({ kind: "bank", accountHolder: "Meera  Rao", accountNumber: "1234 5678 9012", ifsc: "hdfc0001234" });
    expect(method).toMatchObject({ accountHolder: "Meera Rao", accountNumber: "123456789012", ifsc: "HDFC0001234" });
    expect(maskPayoutMethod(method)).toBe("Bank account ••••9012");
  });

  it.each([
    { kind: "upi" as const, upiId: "meera" },
    { kind: "bank" as const, accountHolder: "Meera", accountNumber: "12345", ifsc: "HDFC0001234" },
    { kind: "bank" as const, accountHolder: "Meera", accountNumber: "123456789", ifsc: "HDFC123" },
  ])("rejects %o without echoing it", (input) => {
    expect(() => normalisePayoutMethod(input)).toThrow(/^(Enter|An account)/);
  });
});

describe("UTR", () => {
  it("is required", () => {
    expect(() => normaliseUtr("   ")).toThrow(/UTR/);
    expect(() => normaliseUtr("123")).toThrow(/UTR/);
    expect(normaliseUtr("4123 4567 8901")).toBe("412345678901");
  });
});

describe("earnings", () => {
  it("groups amounts and leaves out reversed money", () => {
    expect(summariseEarnings([
      { status: "held", thisMonth: true, amountPaise: 100 },
      { status: "pending_manual", thisMonth: false, amountPaise: 200 },
      { status: "paid", thisMonth: true, amountPaise: 400 },
      { status: "reversed", thisMonth: true, amountPaise: 800 },
    ])).toEqual({ thisMonthPaise: 500, heldPaise: 100, processingPaise: 200, paidPaise: 400, lifetimePaise: 700 });
  });

  it("starts the month at midnight IST", () => {
    expect(istMonthStart(new Date("2026-03-31T19:00:00.000Z")).toISOString()).toBe("2026-03-31T18:30:00.000Z");
    expect(istMonthStart(new Date("2026-03-31T18:00:00.000Z")).toISOString()).toBe("2026-02-28T18:30:00.000Z");
  });

  it("quotes CSV cells and defuses formulas", () => {
    expect(toCsv([["Event", "Amount"], ['=cmd("x"), live', -5]])).toBe('Event,Amount\r\n"\'=cmd(""x""), live",-5');
  });
});

import { describe, expect, it } from "vitest";
import { computeBookingFees, FEES } from "@/domain/fees";
import type { ClientInquiry } from "@/domain/inquiries";
import type { BookingListItem } from "@/services/backend/types";
import type { ConversationThread, GigApplication, ProposalVersion } from "@/types/marketplace";
import { deadlineLabel } from "./expiry";
import { buildClientInbox, countByTab } from "./inbox";

const NOW = Date.parse("2026-12-06T10:00:00.000Z");
const at = (ms: number) => new Date(NOW + ms).toISOString();
const HOUR = 3_600_000;

describe("deadline labels", () => {
  it("count in hours, then days, and say 'soon' instead of ticking in the last hour", () => {
    expect(deadlineLabel(at(30 * HOUR), "offer", NOW)?.text).toBe("Expires in 30h");
    expect(deadlineLabel(at(72 * HOUR), "offer", NOW)?.text).toBe("Expires in 3 days");
    expect(deadlineLabel(at(HOUR), "offer", NOW)?.text).toBe("Expires in 1h");
    expect(deadlineLabel(at(HOUR - 1), "offer", NOW)).toMatchObject({ text: "Expires soon", urgent: true, over: false });
    expect(deadlineLabel(at(1), "offer", NOW)?.text).toBe("Expires soon");
    expect(deadlineLabel(at(59 * 60_000), "offer", NOW)?.text).toBe(deadlineLabel(at(2 * 60_000), "offer", NOW)?.text);
  });

  it("flips to expired exactly at the deadline", () => {
    expect(deadlineLabel(at(1), "offer", NOW)?.over).toBe(false);
    expect(deadlineLabel(at(0), "offer", NOW)).toMatchObject({ text: "Expired", over: true });
    expect(deadlineLabel(at(-1), "offer", NOW)?.over).toBe(true);
  });

  it("words the 48-hour payment window as a payment, not an offer", () => {
    expect(deadlineLabel(at(31 * HOUR), "payment", NOW)?.text).toBe("Pay within 31h");
    expect(deadlineLabel(at(10 * 60_000), "payment", NOW)?.text).toBe("Payment due soon");
    expect(deadlineLabel(at(-5), "payment", NOW)?.text).toBe("Payment window closed");
  });

  it("treats a date-only deadline as the end of that day in India", () => {
    expect(deadlineLabel("2026-12-06", "offer", NOW)?.over).toBe(false);
    expect(deadlineLabel("2026-12-05", "offer", NOW)?.over).toBe(true);
    expect(deadlineLabel("not a date", "offer", NOW)).toBeNull();
  });
});

describe("the client's fee arithmetic", () => {
  it.each([500_00, 12_345_67, 1_00_000_00])("matches the fee snapshot the server stores for %s paise", (amount) => {
    const fees = computeBookingFees(amount);
    expect(fees.clientTotalPaise).toBe(fees.agreedPaise + fees.clientFeePaise);
    expect(fees.clientFeePaise).toBe(Math.max(FEES.clientFeeMinPaise, Math.round(amount * FEES.clientFeeRate)));
  });
});

const thread = (over: Partial<ConversationThread> & { proposals?: ProposalVersion[] } = {}): ConversationThread => ({
  id: "t1", isSample: false, subject: "Sangeet", clientUserId: "me", clientName: "Me", artistUserId: "a1", artistProfileId: "p1",
  artistName: "Rhea", artistSlug: "rhea", category: "singers-and-vocalists", city: "Mumbai", gigId: null, applicationId: null,
  inquiry: null, bookingId: null, messages: [], proposals: [], createdAt: at(-HOUR), updatedAt: at(-HOUR), ...over,
}) as ConversationThread;
const proposal = (over: Partial<ProposalVersion>): ProposalVersion => ({
  id: "o1", conversationId: "t1", version: 1, proposedByUserId: "a1", proposedByRole: "artist", proposedByName: "Rhea", amountPaise: 2_000_000,
  currency: "INR", eventDate: "2026-12-20", duration: "2h", deliverables: "", inclusions: [], exclusions: [], travelNotes: "",
  cancellationTerms: "", validUntil: at(24 * HOUR), status: "pending", respondsToProposalId: null, createdAt: at(-HOUR), respondedAt: null, ...over,
});
const inquiry = (over: Partial<ClientInquiry>): ClientInquiry => ({
  id: "i1", conversationId: "t9", status: "open", eventTitle: "Mehendi", eventDate: "2026-12-30", city: "Pune", createdAt: at(-HOUR), expiresAt: at(5 * 24 * HOUR),
  artist: { id: "p9", slug: "zarina", displayName: "Zarina", city: "Pune", primaryCategory: "mehendi-artists", specialtyChips: [], coverPublicId: "", avatarPublicId: "", fromPricePaise: null, ratingAvg: 0, ratingCount: 0, responseLabel: "" },
  ...over,
});
const booking = (over: Partial<BookingListItem>): BookingListItem => ({
  id: "b1", isSample: false, title: "Sangeet", status: "awaiting_payment", paymentStatus: "unpaid", viewerRole: "client", otherPartyName: "Rhea",
  eventDate: "2026-12-20", eventTime: "", city: "Mumbai", amountPaise: 2_100_000, paymentDueAt: at(40 * HOUR), completionDueAt: null, ...over,
} as BookingListItem);
const base = { viewerId: "me", gigs: [], applications: [] as GigApplication[], artists: [], now: new Date(NOW) };

describe("the client's inbox", () => {
  it("puts an artist's pending offer under 'awaiting you' with a deadline, and the client's own counter under 'awaiting artist'", () => {
    const rows = buildClientInbox({ ...base, bookings: [], inquiries: [], conversations: [thread({ proposals: [proposal({})] })] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ bucket: "awaiting_you", deadline: { kind: "offer" } });
    expect(rows[0].nextAction).toContain("Respond to Rhea's offer");

    const mine = buildClientInbox({ ...base, bookings: [], inquiries: [], conversations: [thread({ proposals: [proposal({ proposedByUserId: "me", proposedByRole: "client" })] })] });
    expect(mine[0]).toMatchObject({ bucket: "awaiting_artist" });
  });

  it("files an expired offer under closed, and an offer awaiting payment under awaiting you with the payment window", () => {
    const expired = buildClientInbox({ ...base, bookings: [], inquiries: [], conversations: [thread({ proposals: [proposal({ validUntil: at(-HOUR) })] })] });
    expect(expired[0].bucket).toBe("closed");

    const pay = buildClientInbox({ ...base, bookings: [booking({})], inquiries: [], conversations: [thread({ bookingId: "b1", proposals: [proposal({ status: "accepted" })] })] });
    expect(pay[0]).toMatchObject({ bucket: "awaiting_you", kind: "booking", href: "/checkout/b1", deadline: { kind: "payment" } });
    expect(pay[0].nextAction).toContain("₹21,000");
  });

  it("sorts what needs the client first and counts every tab", () => {
    const rows = buildClientInbox({
      ...base,
      bookings: [booking({ id: "b2", status: "confirmed" })],
      conversations: [thread({ id: "t2", bookingId: "b2", proposals: [proposal({ status: "accepted" })] }), thread({ proposals: [proposal({})] })],
      inquiries: [inquiry({}), inquiry({ id: "i2", conversationId: "t8", status: "declined" }), inquiry({ id: "i3", conversationId: "t7", status: "expired" })],
    });
    expect(rows.map((row) => row.bucket)).toEqual(["awaiting_you", "awaiting_artist", "accepted", "closed", "closed"]);
    expect(countByTab(rows)).toEqual({ all: 5, awaiting_you: 1, awaiting_artist: 1, accepted: 1, closed: 2 });
  });

  it("doesn't list an inquiry twice once it has become a negotiation", () => {
    const rows = buildClientInbox({ ...base, bookings: [], conversations: [thread({ id: "t9", proposals: [proposal({ conversationId: "t9" })] })], inquiries: [inquiry({ status: "offer_sent" })] });
    expect(rows).toHaveLength(1);
  });

  it("covers gig applications by status", () => {
    const gig = { id: "g1", clientId: "me", title: "Terrace night" } as never;
    const application = (status: GigApplication["status"], id: string) => ({ id, gigId: "g1", artistProfileId: "p1", status, quotedAmountPaise: 100_000, travelCostPaise: 0, conversationId: null, updatedAt: at(-HOUR) }) as unknown as GigApplication;
    const rows = buildClientInbox({
      ...base, gigs: [gig], bookings: [], inquiries: [], conversations: [],
      artists: [{ id: "p1", displayName: "Rhea", slug: "rhea" }],
      applications: [application("submitted", "a1"), application("in_negotiation", "a2"), application("accepted", "a3"), application("declined", "a4")],
    });
    expect(rows.map((row) => row.bucket).sort()).toEqual(["accepted", "awaiting_artist", "awaiting_you", "closed"]);
  });
});

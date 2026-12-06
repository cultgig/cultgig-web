import type { ClientInquiry } from "@/domain/inquiries";
import { formatPaise } from "@/domain/money";
import { currentPendingProposal, isProposalExpired, latestProposal } from "@/domain/proposals";
import type { BookingListItem } from "@/services/backend/types";
import type { ArtistProfile, ConversationThread, EventGig, GigApplication } from "@/types/marketplace";
import type { DeadlineKind } from "./expiry";

export const INBOX_TABS = [
  { id: "all", label: "All" },
  { id: "awaiting_you", label: "Awaiting you" },
  { id: "awaiting_artist", label: "Awaiting artist" },
  { id: "accepted", label: "Accepted" },
  { id: "closed", label: "Closed" },
] as const;
export type InboxTab = (typeof INBOX_TABS)[number]["id"];
export type InboxBucket = Exclude<InboxTab, "all">;

export interface InboxRow {
  key: string;
  kind: "application" | "inquiry" | "negotiation" | "booking";
  title: string;
  artistName: string;
  /** One line saying what happens next, and by whom. */
  nextAction: string;
  bucket: InboxBucket;
  href: string;
  updatedAt: string;
  deadline?: { until: string; kind: DeadlineKind };
}

export interface InboxSources {
  viewerId: string;
  gigs: EventGig[];
  applications: GigApplication[];
  artists: Pick<ArtistProfile, "id" | "displayName" | "slug">[];
  conversations: ConversationThread[];
  bookings: BookingListItem[];
  inquiries: ClientInquiry[];
  now?: Date;
}

const DEAL_STATUSES = new Set(["confirmed", "in_progress", "completion_pending", "completed"]);

/** Everything in flight for a client, one row per thing, newest first within what needs them. */
export function buildClientInbox(sources: InboxSources): InboxRow[] {
  const now = sources.now ?? new Date();
  const today = now.toISOString().slice(0, 10);
  const rows: InboxRow[] = [];
  const myThreads = sources.conversations.filter((thread) => thread.clientUserId === sources.viewerId);
  const threadIds = new Set(myThreads.map((thread) => thread.id));
  const bookingByThread = new Map(myThreads.flatMap((thread) => {
    const booking = thread.bookingId ? sources.bookings.find((item) => item.id === thread.bookingId) : undefined;
    return booking ? [[thread.id, booking] as const] : [];
  }));

  // Direct inquiries nobody has turned into an offer yet.
  for (const inquiry of sources.inquiries) {
    if (inquiry.status === "offer_sent" && threadIds.has(inquiry.conversationId)) continue;
    const base = { key: `inquiry:${inquiry.id}`, kind: "inquiry" as const, title: inquiry.eventTitle, artistName: inquiry.artist.displayName, href: `/messages/${inquiry.conversationId}`, updatedAt: inquiry.createdAt };
    if (inquiry.status === "open") {
      rows.push({ ...base, bucket: "awaiting_artist", nextAction: `Waiting for ${inquiry.artist.displayName} to reply. Most artists answer within a day.`, deadline: { until: inquiry.expiresAt, kind: "offer" } });
    } else if (inquiry.status === "declined") {
      rows.push({ ...base, bucket: "closed", nextAction: `${inquiry.artist.displayName} can't take this one. Try another artist.` });
    } else if (inquiry.status === "expired") {
      rows.push({ ...base, bucket: "closed", nextAction: "No reply in time. Send it to someone else, or ask again." });
    } else {
      rows.push({ ...base, bucket: "awaiting_you", nextAction: `${inquiry.artist.displayName} sent an offer. Review it.` });
    }
  }

  // Conversations with an offer on the table, and the bookings they became.
  for (const thread of myThreads) {
    const booking = bookingByThread.get(thread.id);
    const base = { key: `thread:${thread.id}`, title: thread.subject, artistName: thread.artistName, href: `/messages/${thread.id}`, updatedAt: thread.updatedAt };
    if (booking) {
      const href = `/bookings/${booking.id}`;
      if (booking.status === "awaiting_payment") {
        rows.push({ ...base, kind: "booking", href: `/checkout/${booking.id}`, bucket: "awaiting_you", nextAction: `Pay ${formatPaise(booking.amountPaise)} to confirm your booking.`, ...(booking.paymentDueAt ? { deadline: { until: booking.paymentDueAt, kind: "payment" as const } } : {}) });
      } else if (DEAL_STATUSES.has(booking.status)) {
        rows.push({ ...base, kind: "booking", href, bucket: "accepted", nextAction: booking.status === "completed" ? "Completed. Leave a review." : "Booked. Open it for the details." });
      } else if (booking.status === "disputed") {
        rows.push({ ...base, kind: "booking", href, bucket: "accepted", nextAction: "A problem is open on this booking." });
      } else if (booking.status === "cancelled") {
        rows.push({ ...base, kind: "booking", href, bucket: "closed", nextAction: "This booking was cancelled." });
      }
      if (["awaiting_payment", ...DEAL_STATUSES, "disputed", "cancelled"].includes(booking.status)) continue;
    }
    if (!thread.proposals.length) continue;
    const pending = currentPendingProposal(thread);
    const latest = latestProposal(thread);
    if (pending && !isProposalExpired(pending, today, now)) {
      const mine = pending.proposedByUserId === sources.viewerId;
      rows.push(mine
        ? { ...base, kind: "negotiation", bucket: "awaiting_artist", nextAction: `Your offer of ${formatPaise(pending.amountPaise)} is with ${thread.artistName}.`, deadline: { until: pending.validUntil, kind: "offer" } }
        : { ...base, kind: "negotiation", bucket: "awaiting_you", nextAction: `Respond to ${thread.artistName}'s offer of ${formatPaise(pending.amountPaise)}: accept, counter or decline.`, deadline: { until: pending.validUntil, kind: "offer" } });
    } else if (pending) {
      rows.push({ ...base, kind: "negotiation", bucket: "closed", nextAction: "The offer expired. Ask for a renewed one." });
    } else if (latest && latest.proposedByUserId === sources.viewerId) {
      rows.push({ ...base, kind: "negotiation", bucket: "awaiting_you", nextAction: `Your last offer ended (${latest.status}). Send a new one or message ${thread.artistName}.` });
    } else {
      rows.push({ ...base, kind: "negotiation", bucket: "awaiting_artist", nextAction: `Waiting for ${thread.artistName}'s next offer.` });
    }
  }

  // Gig applications that have no conversation row of their own.
  const myGigs = new Map(sources.gigs.filter((gig) => gig.clientId === sources.viewerId).map((gig) => [gig.id, gig]));
  for (const application of sources.applications) {
    const gig = myGigs.get(application.gigId);
    if (!gig) continue;
    if (application.conversationId && threadIds.has(application.conversationId) && myThreads.find((t) => t.id === application.conversationId)?.proposals.length) continue;
    const artistName = sources.artists.find((artist) => artist.id === application.artistProfileId)?.displayName ?? "An artist";
    const base = { key: `application:${application.id}`, kind: "application" as const, title: gig.title, artistName, href: `/client/gigs/${gig.id}`, updatedAt: application.updatedAt };
    switch (application.status) {
      case "submitted":
        rows.push({ ...base, bucket: "awaiting_you", nextAction: `${artistName} applied at ${formatPaise(application.quotedAmountPaise + application.travelCostPaise)}. Review and shortlist.` });
        break;
      case "shortlisted":
        rows.push({ ...base, bucket: "awaiting_you", nextAction: `${artistName} is shortlisted. Start a conversation or decide.` });
        break;
      case "in_negotiation":
        rows.push({ ...base, bucket: "awaiting_artist", nextAction: `Talking with ${artistName}. Waiting for their next move.` });
        break;
      case "accepted":
        rows.push({ ...base, bucket: "accepted", nextAction: `${artistName} was chosen for this gig.` });
        break;
      default:
        rows.push({ ...base, bucket: "closed", nextAction: application.status === "withdrawn" ? `${artistName} withdrew.` : `You declined ${artistName}.` });
    }
  }

  const rank: Record<InboxBucket, number> = { awaiting_you: 0, awaiting_artist: 1, accepted: 2, closed: 3 };
  return rows.sort((a, b) => rank[a.bucket] - rank[b.bucket] || b.updatedAt.localeCompare(a.updatedAt));
}

export function countByTab(rows: InboxRow[]): Record<InboxTab, number> {
  return {
    all: rows.length,
    awaiting_you: rows.filter((row) => row.bucket === "awaiting_you").length,
    awaiting_artist: rows.filter((row) => row.bucket === "awaiting_artist").length,
    accepted: rows.filter((row) => row.bucket === "accepted").length,
    closed: rows.filter((row) => row.bucket === "closed").length,
  };
}

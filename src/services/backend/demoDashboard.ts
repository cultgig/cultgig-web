import { NEXT_ACTIONS_PER_KIND, orderNextActions, type NextAction } from "@/domain/dashboard";
import { gigMatchesArtist, totalUnreadMessages } from "@/state/selectors";
import type { ArtistDashboard, MarketplaceSnapshot } from "./types";

/** The demo's smaller version of the server dashboard, built from what the browser already holds. */
export function demoDashboard(snapshot: MarketplaceSnapshot, now: Date): ArtistDashboard {
  const { viewer, myArtistProfile: profile } = snapshot;
  const userId = viewer?.id ?? "";
  const today = now.toISOString().slice(0, 10);
  const bookings = snapshot.bookings.filter((b) => b.artistUserId === userId);
  const upcoming = bookings
    .filter((b) => b.status === "confirmed" && b.eventDate >= today)
    .sort((a, b) => a.eventDate.localeCompare(b.eventDate));
  const threads = snapshot.conversations.filter((c) => c.artistUserId === userId);
  const applications = snapshot.applications.filter((a) => a.artistUserId === userId);
  const unread = totalUnreadMessages(threads, userId);
  const actions: NextAction[] = [];
  const add = (kind: NextAction["kind"], id: string, title: string, detail: string, actionLabel: string, path: string) =>
    actions.push({ id: `${kind}:${id}`, kind, title, detail, actionLabel, path, dueAt: null });

  for (const thread of threads.filter((c) => c.proposals.some((p) => p.status === "pending" && p.proposedByUserId !== userId)).slice(0, NEXT_ACTIONS_PER_KIND)) {
    add("offer", thread.id, "Answer an offer", "A client is waiting for your reply.", "Review offer", `/messages/${thread.id}`);
  }
  for (const b of bookings.filter((item) => item.status === "awaiting_payment")) {
    add("payment_wait", b.id, `Waiting for ${b.clientName} to pay`, b.title, "View booking", `/bookings/${b.id}`);
  }
  for (const b of bookings.filter((item) => item.status === "in_progress")) {
    add("completion", b.id, `Mark ${b.title} complete`, `With ${b.clientName}.`, "Mark complete", `/bookings/${b.id}`);
  }
  const missing = profile?.publishGate?.missing ?? [];
  if (!profile) add("profile", "new", "Set up your artist profile", "Clients can't find you yet.", "Start set-up", "/onboarding/artist");
  else if (missing.length) add("profile", "missing", "Finish your profile", `Still needed: ${missing.map((m) => m.item).join(", ")}.`, "Add details", missing[0]!.screen);
  if (unread) add("messages", "unread", `${unread} unread ${unread === 1 ? "message" : "messages"}`, "Quick replies help you get booked.", "Open messages", "/messages");

  const reviews = snapshot.reviews.filter((r) => r.artistProfileId === profile?.id);
  const applied = new Set(applications.map((a) => a.gigId));
  return {
    nextActions: orderNextActions(actions),
    upcoming: upcoming.slice(0, 3).map((b) => ({
      bookingId: b.id,
      title: b.title,
      otherPartyName: b.clientName,
      city: b.city,
      eventDate: b.eventDate,
      status: b.status,
      amountPaise: b.grossAmountPaise,
    })),
    counts: {
      openApplications: applications.filter((a) => !["declined", "withdrawn", "accepted"].includes(a.status)).length,
      pendingInquiries: 0,
      activeBookings: bookings.filter((b) => ["awaiting_payment", "confirmed", "in_progress", "completion_pending"].includes(b.status)).length,
    },
    earnings: { heldPaise: 0, releasablePaise: 0, paidThisMonthPaise: 0 },
    gigs: snapshot.gigs
      .filter((g) => g.status === "open" && g.clientId !== userId && g.applicationDeadline >= today && !applied.has(g.id) && gigMatchesArtist(g, profile))
      .slice(0, 3)
      .map((g) => ({
        id: g.id,
        title: g.title,
        city: g.city,
        eventDate: g.eventDate,
        budgetMinPaise: Math.round((g.budgetMinInr ?? 0) * 100),
        budgetMaxPaise: Math.round((g.budgetMaxInr ?? 0) * 100),
        matchReasons: [],
      })),
    reviews: {
      ratingAvg: reviews.length ? reviews.reduce((sum, r) => sum + r.ratings.overall, 0) / reviews.length : 0,
      ratingCount: reviews.length,
      latest: reviews.slice(0, 3).map((r) => ({ id: r.id, reviewerName: "Verified client", rating: r.ratings.overall, text: r.text, reply: r.reply ?? "", createdAt: r.createdAt })),
    },
    responseLabel: "Response time not yet available",
    checklist: null,
    newArtist: !applications.length && !bookings.length && !threads.length,
    profileSlug: profile?.slug ?? null,
  };
}

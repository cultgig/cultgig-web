import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import { addCalendarDays, istDateOnly } from "../../../../src/domain/availability";
import { formatTimeLeft, isOfferStage } from "../../../../src/domain/bookings";
import { firstWeekChecklist, NEXT_ACTIONS_PER_KIND, orderNextActions, type NextAction } from "../../../../src/domain/dashboard";
import { formatPaise } from "../../../../src/domain/money";
import { istMonthStart } from "../../../../src/domain/payouts";
import { SHOWN_REVIEW_STATUSES } from "../../../../src/domain/reviews";
import type { ArtistDashboard } from "../../../../src/services/backend/types";
import type { BookingLifecycleStatus } from "../../../../src/types/marketplace";
import { env } from "../../config/env";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  ApplicationModel,
  ArtistProfileModel,
  BookingModel,
  ConversationModel,
  GigModel,
  InquiryModel,
  OfferModel,
  PayoutMethodModel,
  PayoutModel,
  ReviewModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { getPublishGate, responseSpeedLabel } from "../artistProfile/actions";
import { topGigMatches } from "../gigs/actions";
import { cachedDashboard } from "./cache";

/**
 * Everything the artist dashboard shows, in one payload. Every list has a fixed limit and related
 * records are fetched in batches, so the number of queries does not grow with the artist's history.
 */

const ACTIVE = ["awaiting_payment", "confirmed", "in_progress", "completion_pending"];
const OPEN_APPLICATIONS = ["submitted", "shortlisted", "in_negotiation"];
const OFFER_STAGE_STATUSES = ["inquiry", "proposal_received", "negotiating", "offer_accepted", "awaiting_payment"]
  .filter((status) => status === "awaiting_payment" || isOfferStage(status as BookingLifecycleStatus));
const SCAN_LIMIT = 50;

interface BookingRow {
  _id: Types.ObjectId;
  clientId: Types.ObjectId;
  gigId?: Types.ObjectId;
  inquiryId?: Types.ObjectId;
  status: BookingLifecycleStatus;
  eventDate: string;
  eventStartsAt: Date;
  city: string;
  agreedPaise: number;
  awaitingPaymentUntil: Date | null;
}

const BOOKING_FIELDS = "clientId gigId inquiryId status eventDate eventStartsAt city agreedPaise awaitingPaymentUntil";

export function getArtistDashboard(user: AuthenticatedUser): Promise<ArtistDashboard> {
  return cachedDashboard(user.id, () => buildDashboard(user));
}

async function buildDashboard(user: AuthenticatedUser, now = new Date()): Promise<ArtistDashboard> {
  const userId = new Types.ObjectId(user.id);
  const today = istDateOnly(now);
  const tomorrow = addCalendarDays(today, 1);
  const bookings = (filter: Record<string, unknown>, limit: number) =>
    BookingModel.find({ artistId: userId, ...filter }).select(BOOKING_FIELDS).sort({ eventStartsAt: 1 }).limit(limit).lean<BookingRow[]>().exec();

  const profile = await ArtistProfileModel.findOne({ userId }).select("+payoutAccountStatus").lean().exec();

  const [
    negotiating, awaitingPayment, soon, toComplete, upcoming, activeBookings,
    openApplications, totalApplications, pendingInquiries, earnings, payoutMethod, anyPayout,
    unread, reviews, gate,
  ] = await Promise.all([
    bookings({ status: trusted({ $in: OFFER_STAGE_STATUSES }) }, SCAN_LIMIT),
    bookings({ status: "awaiting_payment" }, NEXT_ACTIONS_PER_KIND),
    bookings({ status: "confirmed", eventStartsAt: trusted({ $gt: now }), eventDate: trusted({ $in: [today, tomorrow] }) }, NEXT_ACTIONS_PER_KIND),
    bookings({ status: trusted({ $in: ["confirmed", "in_progress"] }), eventStartsAt: trusted({ $lte: now }) }, NEXT_ACTIONS_PER_KIND),
    bookings({ status: "confirmed", eventStartsAt: trusted({ $gt: now }) }, 3),
    BookingModel.countDocuments({ artistId: userId, status: trusted({ $in: ACTIVE }) }).exec(),
    profile ? ApplicationModel.countDocuments({ artistId: profile._id, status: trusted({ $in: OPEN_APPLICATIONS }) }).exec() : 0,
    profile ? ApplicationModel.countDocuments({ artistId: profile._id }).limit(100).exec() : 0,
    profile ? InquiryModel.countDocuments({ artistId: profile._id, status: "open", expiresAt: trusted({ $gt: now }) }).exec() : 0,
    PayoutModel.aggregate<{ _id: null; heldPaise: number; releasablePaise: number; paidThisMonthPaise: number }>([
      { $match: { artistId: userId, createdAt: { $gte: new Date(now.valueOf() - 5 * 366 * 86_400_000) } } },
      {
        $group: {
          _id: null,
          heldPaise: { $sum: { $cond: [{ $eq: ["$status", "held"] }, "$amountPaise", 0] } },
          releasablePaise: { $sum: { $cond: [{ $in: ["$status", ["releasable", "released", "pending_manual", "failed"]] }, "$amountPaise", 0] } },
          paidThisMonthPaise: {
            $sum: { $cond: [{ $and: [{ $eq: ["$status", "paid"] }, { $gte: ["$paidAt", istMonthStart(now)] }] }, "$amountPaise", 0] },
          },
        },
      },
    ]).exec(),
    PayoutMethodModel.exists({ userId }),
    PayoutModel.exists({ artistId: userId }),
    ConversationModel.aggregate<{ _id: null; count: number }>([
      { $match: { participants: userId } },
      { $group: { _id: null, count: { $sum: { $ifNull: [`$unread.${user.id}`, 0] } } } },
    ]).exec(),
    ReviewModel.find({ artistId: userId, status: trusted({ $in: SHOWN_REVIEW_STATUSES }) })
      .select("rating text artistReply createdAt")
      .sort({ createdAt: -1, _id: -1 })
      .limit(3)
      .lean<{ _id: Types.ObjectId; rating: number; text: string; artistReply: string; createdAt: Date }[]>()
      .exec(),
    profile ? getPublishGate(user, profile) : null,
  ]);

  const offers = negotiating.length
    ? await OfferModel.find({ bookingId: trusted({ $in: negotiating.map((row) => row._id) }), status: "pending", fromRole: "client", expiresAt: trusted({ $gt: now }) })
      .select("bookingId amountPaise expiresAt")
      .sort({ expiresAt: 1 })
      .limit(NEXT_ACTIONS_PER_KIND)
      .lean<{ bookingId: Types.ObjectId; amountPaise: number; expiresAt: Date }[]>()
      .exec()
    : [];

  // Names and titles for every booking mentioned, in one batch each.
  const shown = [...negotiating, ...awaitingPayment, ...soon, ...toComplete, ...upcoming];
  const [clients, gigTitles, inquiryTitles, gigs] = await Promise.all([
    UserModel.find({ _id: trusted({ $in: shown.map((row) => row.clientId) }) }).select("name").lean().exec(),
    GigModel.find({ _id: trusted({ $in: shown.map((row) => row.gigId).filter(Boolean) }) }).select("title").lean().exec(),
    InquiryModel.find({ _id: trusted({ $in: shown.map((row) => row.inquiryId).filter(Boolean) }) }).select("eventTitle").lean().exec(),
    profile ? topGigMatches(user, 3) : [],
  ]);
  const names = new Map(clients.map((client) => [String(client._id), String(client.name)]));
  const titles = new Map<string, string>([
    ...gigTitles.map((gig) => [String(gig._id), String(gig.title)] as const),
    ...inquiryTitles.map((inquiry) => [String(inquiry._id), String(inquiry.eventTitle)] as const),
  ]);
  const title = (row: BookingRow) => titles.get(String(row.gigId)) ?? titles.get(String(row.inquiryId)) ?? "Marketplace booking";
  const client = (row: BookingRow) => names.get(String(row.clientId)) ?? "Cultgig member";
  const byId = new Map(negotiating.map((row) => [String(row._id), row]));
  const bookingAction = (kind: NextAction["kind"], row: BookingRow, rest: Pick<NextAction, "title" | "detail" | "actionLabel"> & { dueAt?: Date | null }): NextAction => ({
    id: `${kind}:${row._id}`,
    kind,
    path: `/bookings/${row._id}`,
    ...rest,
    dueAt: rest.dueAt?.toISOString() ?? null,
  });

  const actions: NextAction[] = [];
  for (const offer of offers) {
    const row = byId.get(String(offer.bookingId))!;
    actions.push(bookingAction("offer", row, {
      title: `Answer ${client(row)}'s offer`,
      detail: `${formatPaise(offer.amountPaise)} for ${title(row)}. Expires ${formatTimeLeft(offer.expiresAt, now)}.`,
      actionLabel: "Review offer",
      dueAt: offer.expiresAt,
    }));
  }
  for (const row of awaitingPayment) {
    actions.push(bookingAction("payment_wait", row, {
      title: `Waiting for ${client(row)} to pay`,
      detail: `${title(row)} on ${row.eventDate}.${row.awaitingPaymentUntil ? ` Payment window closes ${formatTimeLeft(row.awaitingPaymentUntil, now)}.` : ""}`,
      actionLabel: "View booking",
      dueAt: row.awaitingPaymentUntil,
    }));
  }
  for (const row of soon) {
    actions.push(bookingAction("event_soon", row, {
      title: `${title(row)} is ${row.eventDate === today ? "today" : "tomorrow"}`,
      detail: `With ${client(row)} in ${row.city}.`,
      actionLabel: "See details",
      dueAt: row.eventStartsAt,
    }));
  }
  for (const row of toComplete) {
    actions.push(bookingAction("completion", row, {
      title: `Mark ${title(row)} complete`,
      detail: `${client(row)} then confirms it, and your payout follows.`,
      actionLabel: "Mark complete",
      dueAt: row.eventStartsAt,
    }));
  }

  const published = profile?.status === "published";
  const payoutReady = env.PAYOUT_MODE === "route" ? profile?.payoutAccountStatus === "activated" : Boolean(payoutMethod);
  if (!payoutReady && (published || anyPayout)) {
    actions.push({
      id: "payout_setup",
      kind: "payout_setup",
      title: "Set up how you get paid",
      detail: "We can't pay you until this is done.",
      actionLabel: "Set up payouts",
      path: env.PAYOUT_MODE === "route" ? "/artist/earnings/payouts" : "/settings?tab=payout",
      dueAt: null,
    });
  }
  const missing = gate?.missing ?? [];
  if (!profile || missing.length) {
    actions.push({
      id: "profile",
      kind: "profile",
      title: profile ? "Finish your profile" : "Set up your artist profile",
      detail: profile ? `Still needed: ${missing.map((item) => item.item).join(", ")}.` : "Clients can't find you yet.",
      actionLabel: profile ? "Add details" : "Start set-up",
      path: profile ? missing[0]!.screen : "/onboarding/artist",
      dueAt: null,
    });
  } else if (!published && !profile.staffHold) {
    actions.push({ id: "profile", kind: "profile", title: "Publish your profile", detail: "Everything needed is there.", actionLabel: "Publish", path: "/artist/profile", dueAt: null });
  }
  const unreadMessages = unread[0]?.count ?? 0;
  if (unreadMessages) {
    actions.push({
      id: "messages",
      kind: "messages",
      title: `${unreadMessages} unread ${unreadMessages === 1 ? "message" : "messages"}`,
      detail: "Quick replies help you get booked.",
      actionLabel: "Open messages",
      path: "/messages",
      dueAt: null,
    });
  }

  const quickAnswers = (profile?.quickAnswers ?? {}) as Record<string, unknown>;
  const medianReplyMinutes = profile?.responseStats?.medianReplyMinutes ?? null;
  return {
    nextActions: orderNextActions(actions),
    upcoming: upcoming.map((row) => ({
      bookingId: String(row._id),
      title: title(row),
      otherPartyName: client(row),
      city: row.city,
      eventDate: row.eventDate,
      status: row.status,
      amountPaise: row.agreedPaise,
    })),
    counts: { openApplications, pendingInquiries, activeBookings },
    earnings: {
      heldPaise: earnings[0]?.heldPaise ?? 0,
      releasablePaise: earnings[0]?.releasablePaise ?? 0,
      paidThisMonthPaise: earnings[0]?.paidThisMonthPaise ?? 0,
    },
    gigs,
    reviews: {
      ratingAvg: profile?.ratingAvg ?? 0,
      ratingCount: profile?.ratingCount ?? 0,
      latest: reviews.map((review) => ({
        id: String(review._id),
        reviewerName: "Verified client",
        rating: review.rating,
        text: review.text,
        reply: review.artistReply ?? "",
        createdAt: review.createdAt.toISOString(),
      })),
    },
    responseLabel: responseSpeedLabel(medianReplyMinutes),
    checklist: profile
      ? firstWeekChecklist({
        profileCreatedAt: profile.createdAt,
        now,
        published,
        applications: totalApplications,
        replySpeed: typeof quickAnswers.replySpeed === "string" ? quickAnswers.replySpeed : null,
        medianReplyMinutes,
      })
      : null,
    newArtist: !totalApplications && !pendingInquiries && !negotiating.length && !activeBookings && !anyPayout && !profile?.completedBookings,
    profileSlug: profile?.slug ?? null,
  };
}

import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import { addCalendarDays, istDateOnly } from "../../../../src/domain/availability";
import { formatTimeLeft, isOfferStage } from "../../../../src/domain/bookings";
import { CLIENT_BUDGET_BANDS } from "../../../../src/domain/clientOnboardingQuestions";
import { orderClientNextActions, type ClientNextAction } from "../../../../src/domain/clientDashboard";
import { firstWeekChecklist, NEXT_ACTIONS_PER_KIND, orderNextActions, type NextAction } from "../../../../src/domain/dashboard";
import { formatPaise } from "../../../../src/domain/money";
import { istMonthStart } from "../../../../src/domain/payouts";
import { SHOWN_REVIEW_STATUSES } from "../../../../src/domain/reviews";
import type { ArtistDashboard, ClientDashboard } from "../../../../src/services/backend/types";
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
  PaymentModel,
  PayoutMethodModel,
  PayoutModel,
  ReviewModel,
  SavedArtistModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { getPublishGate, responseSpeedLabel } from "../artistProfile/actions";
import { topGigMatches } from "../gigs/actions";
import { cachedDashboard } from "./cache";
import { searchArtists, searchArtistsInput } from "../search/artistSearch";
import { ONBOARDING_CATEGORIES } from "../../../../src/domain/onboardingQuestions";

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

export function getClientDashboard(user: AuthenticatedUser): Promise<ClientDashboard> {
  return cachedDashboard(user.id, () => buildClientDashboard(user), Date.now(), "client");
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

const CLIENT_ACTIVE_BOOKING_STATUSES = ["awaiting_payment", "confirmed", "in_progress", "completion_pending", "disputed"];
const CLIENT_NEGOTIATION_STATUSES = ["inquiry", "proposal_received", "negotiating", "offer_accepted"];
const CLIENT_ACCEPTED_BOOKING_STATUSES = ["awaiting_payment", "confirmed", "in_progress", "completion_pending", "completed", "cancelled", "disputed"];

interface ClientBookingRow {
  _id: Types.ObjectId;
  artistId: Types.ObjectId;
  gigId?: Types.ObjectId;
  inquiryId?: Types.ObjectId;
  eventDate: string;
  eventStartsAt: Date;
  city: string;
  status: string;
  feeSnapshot?: { clientTotalPaise?: number };
  awaitingPaymentUntil?: Date | null;
  completionDueAt?: Date | null;
}

interface ClientOfferRow extends ClientBookingRow {
  offer: { amountPaise: number; expiresAt: Date };
}

interface ClientGigRow {
  _id: Types.ObjectId;
  title: string;
  eventDate: string;
  expiresAt: Date | null;
  updatedAt: Date;
}

interface ClientUserRow {
  name: string;
  clientProfile?: {
    city?: string;
    quickAnswers?: Record<string, unknown>;
    completedAt?: Date | null;
  };
  onboarding?: { client?: { completedAt?: Date | null } };
}

interface ClientApplicantActivityRow {
  _id: Types.ObjectId;
  gigId: Types.ObjectId;
  artistId: Types.ObjectId;
  gigTitle: string;
  createdAt: Date;
}

interface ClientOfferActivityRow {
  _id: Types.ObjectId;
  bookingId: Types.ObjectId;
  artistId: Types.ObjectId;
  gigId?: Types.ObjectId;
  inquiryId?: Types.ObjectId;
  amountPaise: number;
  createdAt: Date;
}

interface ClientPaymentActivityRow {
  _id: Types.ObjectId;
  bookingId: Types.ObjectId;
  artistId: Types.ObjectId;
  gigId?: Types.ObjectId;
  inquiryId?: Types.ObjectId;
  createdAt: Date;
}

interface ClientReviewActivityRow {
  _id: Types.ObjectId;
  artistId: Types.ObjectId;
  createdAt: Date;
  rating: number;
}

const DATE_TIME_FIELDS = "artistId gigId inquiryId status eventDate eventStartsAt city feeSnapshot awaitingPaymentUntil completionDueAt";

async function buildClientDashboard(user: AuthenticatedUser, now = new Date()): Promise<ClientDashboard> {
  const userId = new Types.ObjectId(user.id);
  const today = istDateOnly(now);
  const tomorrow = addCalendarDays(today, 1);
  const expiringBefore = new Date(now.valueOf() + 3 * 86_400_000);
  const [
    userRow,
    offers,
    paymentWait,
    eventSoon,
    toComplete,
    upcoming,
    reviewsToWrite,
    gigSummaryRows,
    bookingCountRows,
    applicationCountRows,
    paymentSummaryRows,
    unreadRows,
    recentApplicants,
    recentOffers,
    recentReviews,
    savedArtistCount,
    hasInquiry,
  ] = await Promise.all([
    UserModel.findById(userId)
      .select("name clientProfile.city clientProfile.quickAnswers clientProfile.completedAt onboarding.client.completedAt")
      .lean<ClientUserRow | null>()
      .exec(),
    BookingModel.aggregate<ClientOfferRow>([
      { $match: { clientId: userId, status: trusted({ $in: OFFER_STAGE_STATUSES }) } },
      {
        $lookup: {
          from: OfferModel.collection.collectionName,
          let: { bookingId: "$_id" },
          pipeline: [
            {
              $match: {
                status: "pending",
                fromRole: "artist",
                expiresAt: trusted({ $gt: now }),
                $expr: { $eq: ["$bookingId", "$$bookingId"] },
              },
            },
            { $sort: { expiresAt: 1 } },
            { $limit: 1 },
            { $project: { amountPaise: 1, expiresAt: 1 } },
          ],
          as: "offerRows",
        },
      },
      { $unwind: "$offerRows" },
      { $sort: { "offerRows.expiresAt": 1, _id: 1 } },
      { $limit: 3 },
      { $project: { ...Object.fromEntries(DATE_TIME_FIELDS.split(" ").map((field) => [field, 1])), offer: "$offerRows" } },
    ]).exec(),
    BookingModel.find({
      clientId: userId,
      status: "awaiting_payment",
      awaitingPaymentUntil: trusted({ $gt: now }),
    }).select(DATE_TIME_FIELDS).sort({ awaitingPaymentUntil: 1, _id: 1 }).limit(3).lean<ClientBookingRow[]>().exec(),
    BookingModel.find({
      clientId: userId,
      status: trusted({ $in: ["confirmed", "in_progress"] }),
      eventDate: trusted({ $in: [today, tomorrow] }),
    }).select(DATE_TIME_FIELDS).sort({ eventStartsAt: 1, _id: 1 }).limit(3).lean<ClientBookingRow[]>().exec(),
    BookingModel.find({
      clientId: userId,
      status: "completion_pending",
    }).select(DATE_TIME_FIELDS).sort({ completionDueAt: 1, _id: 1 }).limit(3).lean<ClientBookingRow[]>().exec(),
    BookingModel.find({
      clientId: userId,
      status: "confirmed",
      eventStartsAt: trusted({ $gt: now }),
    }).select(DATE_TIME_FIELDS).sort({ eventStartsAt: 1, _id: 1 }).limit(3).lean<ClientBookingRow[]>().exec(),
    BookingModel.aggregate<ClientBookingRow>([
      { $match: { clientId: userId, status: "completed" } },
      {
        $lookup: {
          from: ReviewModel.collection.collectionName,
          localField: "_id",
          foreignField: "bookingId",
          as: "reviewRows",
        },
      },
      { $match: { "reviewRows.0": { $exists: false } } },
      { $sort: { completedAt: -1, _id: -1 } },
      { $limit: 3 },
      { $project: Object.fromEntries(DATE_TIME_FIELDS.split(" ").map((field) => [field, 1])) },
    ]).exec(),
    GigModel.aggregate<{
      stats: { total: number; open: number }[];
      drafts: ClientGigRow[];
      expiring: ClientGigRow[];
    }>([
      { $match: { clientId: userId } },
      {
        $facet: {
          stats: [
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                open: { $sum: { $cond: [{ $and: [{ $eq: ["$status", "open"] }, { $gt: ["$expiresAt", now] }] }, 1, 0] } },
              },
            },
          ],
          drafts: [
            { $match: { status: "draft" } },
            { $sort: { updatedAt: -1, _id: -1 } },
            { $limit: 3 },
            { $project: { title: 1, eventDate: 1, expiresAt: 1, updatedAt: 1 } },
          ],
          expiring: [
            { $match: { status: "open", expiresAt: { $gt: now, $lte: expiringBefore } } },
            { $sort: { expiresAt: 1, _id: 1 } },
            { $limit: 3 },
            { $project: { title: 1, eventDate: 1, expiresAt: 1, updatedAt: 1 } },
          ],
        },
      },
    ]).exec(),
    BookingModel.aggregate<{
      liveNegotiations: number;
      activeBookings: number;
      hasAcceptedOffer: number;
    }>([
      { $match: { clientId: userId } },
      {
        $group: {
          _id: null,
          liveNegotiations: { $sum: { $cond: [{ $in: ["$status", CLIENT_NEGOTIATION_STATUSES] }, 1, 0] } },
          activeBookings: { $sum: { $cond: [{ $in: ["$status", CLIENT_ACTIVE_BOOKING_STATUSES] }, 1, 0] } },
          hasAcceptedOffer: { $max: { $cond: [{ $in: ["$status", CLIENT_ACCEPTED_BOOKING_STATUSES] }, 1, 0] } },
        },
      },
      { $project: { _id: 0, liveNegotiations: 1, activeBookings: 1, hasAcceptedOffer: 1 } },
    ]).exec(),
    ApplicationModel.aggregate<{ count: number }>([
      { $lookup: { from: GigModel.collection.collectionName, localField: "gigId", foreignField: "_id", as: "gig" } },
      { $unwind: "$gig" },
      { $match: { status: "submitted", "gig.clientId": userId } },
      { $count: "count" },
    ]).exec(),
    PaymentModel.aggregate<{
      spend: { thisMonthPaise: number; lifetimePaise: number; heldUpcomingPaise: number }[];
      recent: ClientPaymentActivityRow[];
    }>([
      { $match: { status: trusted({ $in: ["paid", "refund_pending", "refunded"] }), capturedAt: trusted({ $ne: null }) } },
      { $lookup: { from: BookingModel.collection.collectionName, localField: "bookingId", foreignField: "_id", as: "booking" } },
      { $unwind: "$booking" },
      { $match: { "booking.clientId": userId } },
      {
        $facet: {
          spend: [
            {
              $group: {
                _id: null,
                lifetimePaise: {
                  $sum: { $max: [0, { $subtract: ["$capturedPaise", { $ifNull: ["$refundedPaise", 0] }] }] },
                },
                thisMonthPaise: {
                  $sum: {
                    $cond: [
                      { $gte: ["$capturedAt", istMonthStart(now)] },
                      { $max: [0, { $subtract: ["$capturedPaise", { $ifNull: ["$refundedPaise", 0] }] }] },
                      0,
                    ],
                  },
                },
                heldUpcomingPaise: {
                  $sum: {
                    $cond: [
                      { $and: [{ $eq: ["$booking.status", "confirmed"] }, { $gt: ["$booking.eventStartsAt", now] }] },
                      { $max: [0, { $subtract: ["$capturedPaise", { $ifNull: ["$refundedPaise", 0] }] }] },
                      0,
                    ],
                  },
                },
              },
            },
            { $project: { _id: 0, thisMonthPaise: 1, lifetimePaise: 1, heldUpcomingPaise: 1 } },
          ],
          recent: [
            { $match: { status: "paid" } },
            { $sort: { capturedAt: -1, _id: -1 } },
            { $limit: 5 },
            {
              $project: {
                _id: 1,
                bookingId: "$booking._id",
                artistId: "$booking.artistId",
                gigId: "$booking.gigId",
                inquiryId: "$booking.inquiryId",
                createdAt: "$capturedAt",
              },
            },
          ],
        },
      },
    ]).exec(),
    ConversationModel.aggregate<{ _id: null; count: number }>([
      { $match: { participants: userId } },
      { $group: { _id: null, count: { $sum: { $ifNull: [`$unread.${user.id}`, 0] } } } },
    ]).exec(),
    ApplicationModel.aggregate<ClientApplicantActivityRow>([
      { $lookup: { from: GigModel.collection.collectionName, localField: "gigId", foreignField: "_id", as: "gig" } },
      { $unwind: "$gig" },
      { $match: { "gig.clientId": userId } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $limit: 5 },
      { $project: { gigId: 1, artistId: 1, createdAt: 1, gigTitle: { $arrayElemAt: ["$gig.title", 0] } } },
    ]).exec(),
    OfferModel.aggregate<ClientOfferActivityRow>([
      { $match: { fromRole: "artist" } },
      { $lookup: { from: BookingModel.collection.collectionName, localField: "bookingId", foreignField: "_id", as: "booking" } },
      { $unwind: "$booking" },
      { $match: { "booking.clientId": userId } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $limit: 5 },
      {
        $project: {
          bookingId: "$booking._id",
          artistId: "$booking.artistId",
          gigId: "$booking.gigId",
          inquiryId: "$booking.inquiryId",
          amountPaise: 1,
          createdAt: 1,
        },
      },
    ]).exec(),
    ReviewModel.find({ clientId: userId, status: trusted({ $in: SHOWN_REVIEW_STATUSES }) })
      .select("artistId rating createdAt")
      .sort({ createdAt: -1, _id: -1 })
      .limit(5)
      .lean<ClientReviewActivityRow[]>()
      .exec(),
    SavedArtistModel.countDocuments({ clientId: userId }).exec(),
    InquiryModel.exists({ clientId: userId }),
  ]);

  const gigSummary = gigSummaryRows[0];
  const bookingCounts = bookingCountRows[0];
  const paymentSummary = paymentSummaryRows[0];
  const stats = gigSummary?.stats[0];
  const draftGigs = gigSummary?.drafts ?? [];
  const expiringGigs = gigSummary?.expiring ?? [];
  const activityPayments = paymentSummary?.recent ?? [];

  const bookingRows = [...offers, ...paymentWait, ...eventSoon, ...toComplete, ...upcoming, ...reviewsToWrite];
  const artistUserIds = [
    ...bookingRows.map((row) => String(row.artistId)),
    ...recentOffers.map((row) => String(row.artistId)),
    ...activityPayments.map((row) => String(row.artistId)),
    ...recentReviews.map((row) => String(row.artistId)),
  ];
  const applicantProfileIds = recentApplicants.map((row) => row.artistId);
  const gigIds = [
    ...bookingRows.flatMap((row) => row.gigId ? [row.gigId] : []),
    ...recentOffers.flatMap((row) => row.gigId ? [row.gigId] : []),
    ...activityPayments.flatMap((row) => row.gigId ? [row.gigId] : []),
    ...draftGigs.map((row) => row._id),
    ...expiringGigs.map((row) => row._id),
  ];
  const inquiryIds = [
    ...bookingRows.flatMap((row) => row.inquiryId ? [row.inquiryId] : []),
    ...recentOffers.flatMap((row) => row.inquiryId ? [row.inquiryId] : []),
    ...activityPayments.flatMap((row) => row.inquiryId ? [row.inquiryId] : []),
  ];
  const uniqueArtistUserIds = [...new Set(artistUserIds)].map((id) => new Types.ObjectId(id));
  const uniqueApplicantProfileIds = [...new Set(applicantProfileIds.map(String))].map((id) => new Types.ObjectId(id));
  const uniqueGigIds = [...new Set(gigIds.map(String))].map((id) => new Types.ObjectId(id));
  const uniqueInquiryIds = [...new Set(inquiryIds.map(String))].map((id) => new Types.ObjectId(id));

  const [profiles, gigs, inquiries] = await Promise.all([
    ArtistProfileModel.find({
      $or: [
        { userId: trusted({ $in: uniqueArtistUserIds }) },
        { _id: trusted({ $in: uniqueApplicantProfileIds }) },
      ],
    }).select("_id userId displayName").lean<{ _id: Types.ObjectId; userId: Types.ObjectId; displayName: string }[]>().exec(),
    uniqueGigIds.length
      ? GigModel.find({ _id: trusted({ $in: uniqueGigIds }) }).select("_id title").lean<{ _id: Types.ObjectId; title: string }[]>().exec()
      : Promise.resolve([]),
    uniqueInquiryIds.length
      ? InquiryModel.find({ _id: trusted({ $in: uniqueInquiryIds }) }).select("_id eventTitle").lean<{ _id: Types.ObjectId; eventTitle: string }[]>().exec()
      : Promise.resolve([]),
  ]);
  const artistNamesByUserId = new Map(profiles.map((profile) => [String(profile.userId), profile.displayName]));
  const artistNamesByProfileId = new Map(profiles.map((profile) => [String(profile._id), profile.displayName]));
  const gigTitles = new Map(gigs.map((gig) => [String(gig._id), gig.title]));
  const inquiryTitles = new Map(inquiries.map((inquiry) => [String(inquiry._id), inquiry.eventTitle]));
  const artistName = (artistId: Types.ObjectId) => artistNamesByUserId.get(String(artistId)) ?? "Artist";
  const titleOf = (row: Pick<ClientBookingRow, "gigId" | "inquiryId">) =>
    (row.gigId ? gigTitles.get(String(row.gigId)) : undefined)
    ?? (row.inquiryId ? inquiryTitles.get(String(row.inquiryId)) : undefined)
    ?? "your event";
  const nextActions: ClientNextAction[] = [];

  for (const offer of offers) {
    const name = artistName(offer.artistId);
    const title = titleOf(offer);
    nextActions.push({
      id: `offer:${String(offer._id)}`,
      kind: "offer",
      title: `${name} sent you an offer`,
      detail: `${formatPaise(offer.offer.amountPaise)} for ${title}. Expires ${formatTimeLeft(offer.offer.expiresAt, now)}.`,
      actionLabel: "Review offer",
      path: `/bookings/${String(offer._id)}`,
      dueAt: offer.offer.expiresAt.toISOString(),
    });
  }
  for (const booking of paymentWait) {
    const dueAt = booking.awaitingPaymentUntil ?? null;
    nextActions.push({
      id: `payment:${String(booking._id)}`,
      kind: "payment",
      title: `Payment due for ${titleOf(booking)}`,
      detail: dueAt ? `Complete payment within ${formatTimeLeft(dueAt, now)}.` : "Complete payment to confirm this booking.",
      actionLabel: "Pay now",
      path: `/bookings/${String(booking._id)}`,
      dueAt: dueAt?.toISOString() ?? null,
    });
  }
  for (const booking of eventSoon) {
    nextActions.push({
      id: `event:${String(booking._id)}`,
      kind: "event",
      title: `${titleOf(booking)} is ${booking.eventDate === today ? "today" : "tomorrow"}`,
      detail: `With ${artistName(booking.artistId)} in ${booking.city}.`,
      actionLabel: "View event",
      path: `/bookings/${String(booking._id)}`,
      dueAt: booking.eventStartsAt.toISOString(),
    });
  }
  for (const booking of toComplete) {
    nextActions.push({
      id: `completion:${String(booking._id)}`,
      kind: "completion",
      title: `Confirm ${titleOf(booking)} is complete`,
      detail: `${artistName(booking.artistId)} marked the work complete.`,
      actionLabel: "Confirm completion",
      path: `/bookings/${String(booking._id)}`,
      dueAt: booking.completionDueAt?.toISOString() ?? null,
    });
  }
  for (const booking of reviewsToWrite) {
    nextActions.push({
      id: `review:${String(booking._id)}`,
      kind: "review",
      title: `Review ${artistName(booking.artistId)}`,
      detail: `Share how ${titleOf(booking)} went.`,
      actionLabel: "Write a review",
      path: `/bookings/${String(booking._id)}#booking-review`,
      dueAt: null,
    });
  }
  for (const gig of draftGigs) {
    nextActions.push({
      id: `draft:${String(gig._id)}`,
      kind: "draft",
      title: `Finish “${gig.title || "your gig"}”`,
      detail: "Complete the details to publish your draft.",
      actionLabel: "Finish draft",
      path: `/client/gigs/${String(gig._id)}/edit`,
      dueAt: null,
    });
  }
  for (const gig of expiringGigs) {
    nextActions.push({
      id: `expiring:${String(gig._id)}`,
      kind: "expiring",
      title: `“${gig.title}” is expiring soon`,
      detail: `This gig closes on ${gig.expiresAt?.toISOString().slice(0, 10) ?? "an upcoming date"}.`,
      actionLabel: "Review gig",
      path: `/client/gigs/${String(gig._id)}`,
      dueAt: gig.expiresAt?.toISOString() ?? null,
    });
  }
  const unreadMessages = unreadRows[0]?.count ?? 0;
  if (unreadMessages > 0) {
    nextActions.push({
      id: "messages",
      kind: "messages",
      title: `${unreadMessages} unread ${unreadMessages === 1 ? "message" : "messages"}`,
      detail: "Reply to artists and keep your plans moving.",
      actionLabel: "Open messages",
      path: "/messages",
      dueAt: null,
    });
  }

  const activity = [
    ...recentApplicants.map((row) => ({
      id: `applicant:${String(row._id)}`,
      kind: "applicant" as const,
      title: `${artistNamesByProfileId.get(String(row.artistId)) ?? "An artist"} applied to your gig`,
      detail: row.gigTitle,
      createdAt: row.createdAt,
      path: `/client/gigs/${String(row.gigId)}`,
    })),
    ...recentOffers.map((row) => ({
      id: `offer:${String(row._id)}`,
      kind: "offer" as const,
      title: `${artistName(row.artistId)} sent you an offer`,
      detail: `${formatPaise(row.amountPaise)} for ${titleOf(row)}`,
      createdAt: row.createdAt,
      path: `/bookings/${String(row.bookingId)}`,
    })),
    ...activityPayments.map((row) => ({
      id: `payment:${String(row.bookingId)}`,
      kind: "payment" as const,
      title: "Payment confirmed",
      detail: `${titleOf(row)} with ${artistName(row.artistId)}`,
      createdAt: row.createdAt,
      path: `/bookings/${String(row.bookingId)}`,
    })),
    ...recentReviews.map((row) => ({
      id: `review:${String(row._id)}`,
      kind: "review" as const,
      title: `You reviewed ${artistName(row.artistId)}`,
      detail: `You left a ${row.rating}-star review.`,
      createdAt: row.createdAt,
      path: "/client/reviews",
    })),
  ]
    .sort((left, right) => right.createdAt.valueOf() - left.createdAt.valueOf() || right.id.localeCompare(left.id))
    .slice(0, 5)
    .map((item) => ({ ...item, createdAt: item.createdAt.toISOString() }));

  const profile = userRow?.clientProfile;
  const quickAnswers = profile?.quickAnswers ?? {};
  const rawCategories = quickAnswers.c2;
  const categories = Array.isArray(rawCategories)
    ? rawCategories.filter((value): value is (typeof ONBOARDING_CATEGORIES)[number] =>
      typeof value === "string" && (ONBOARDING_CATEGORIES as readonly string[]).includes(value))
    : [];
  const city = typeof profile?.city === "string" ? profile.city.trim() : "";
  const band = quickAnswers.c4;
  const budget = typeof band === "string" && (CLIENT_BUDGET_BANDS as readonly string[]).includes(band)
    ? {
      under_5k: { maxPricePaise: 500_000 },
      "5k_to_15k": { minPricePaise: 500_000, maxPricePaise: 1_500_000 },
      "15k_to_50k": { minPricePaise: 1_500_000, maxPricePaise: 5_000_000 },
      above_50k: { minPricePaise: 5_000_000 },
      not_sure: {},
    }[band as (typeof CLIENT_BUDGET_BANDS)[number]]
    : {};
  const searchInput = searchArtistsInput.parse({
    ...(city ? { city } : {}),
    ...(categories.length ? { categories } : {}),
    ...budget,
    sort: "best",
    limit: 4,
  });
  const recommendations = await searchArtists(searchInput, { excludeBookedByClientId: userId });

  const onboardingDone = Boolean(userRow?.onboarding?.client?.completedAt ?? profile?.completedAt);
  const hasGigs = (stats?.total ?? 0) > 0;
  const browsedOrPosted = hasGigs || savedArtistCount > 0 || Boolean(hasInquiry);
  const hasAcceptedOffer = Boolean(bookingCounts?.hasAcceptedOffer);
  const checklist = [
    { id: "onboarding", label: "Complete your hiring profile", done: onboardingDone, path: "/onboarding/client" },
    { id: "first-step", label: "Post your first gig or browse artists", done: browsedOrPosted, path: "/explore" },
    { id: "shortlist", label: "Shortlist 3 artists", done: savedArtistCount >= 3, path: "/client/saved" },
    { id: "offer", label: "Accept an offer", done: hasAcceptedOffer, path: "/messages" },
  ];
  const newClient = !checklist.every((item) => item.done);
  const spend = paymentSummary?.spend[0];

  return {
    nextActions: orderClientNextActions(nextActions),
    upcoming: upcoming.map((booking) => ({
      bookingId: String(booking._id),
      title: titleOf(booking),
      artistName: artistName(booking.artistId),
      city: booking.city,
      eventDate: booking.eventDate,
      amountPaise: booking.feeSnapshot?.clientTotalPaise ?? 0,
    })),
    counts: {
      openGigs: stats?.open ?? 0,
      newApplicants: applicationCountRows[0]?.count ?? 0,
      liveNegotiations: bookingCounts?.liveNegotiations ?? 0,
      activeBookings: bookingCounts?.activeBookings ?? 0,
    },
    spend: {
      thisMonthPaise: spend?.thisMonthPaise ?? 0,
      lifetimePaise: spend?.lifetimePaise ?? 0,
      heldUpcomingPaise: spend?.heldUpcomingPaise ?? 0,
    },
    recommended: recommendations.items,
    recentActivity: activity,
    checklist: newClient ? checklist : null,
    newClient,
  };
}

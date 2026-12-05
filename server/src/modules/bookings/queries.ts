import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import { istDateTimeToDate } from "../../../../src/domain/availability";
import { bookingActions, canRevealContacts } from "../../../../src/domain/bookings";
import type {
  BookingDetails,
  BookingListFilters,
  BookingListItem,
  BookingPage,
} from "../../../../src/services/backend/types";
import type { BookingLifecycleStatus, MarketplaceRole, PaymentStatus } from "../../../../src/types/marketplace";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  ArtistProfileModel,
  BookingModel,
  ConversationModel,
  GigModel,
  InquiryModel,
  OfferModel,
  ReportModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { bookingConversationFilter, participantRole, type BookingDoc } from "./lifecycle";

const PAGE_SIZE = 20;
const PAST_STATUSES: readonly BookingLifecycleStatus[] = ["completed", "cancelled"];

const iso = (value: Date | null | undefined): string | null => value?.toISOString() ?? null;

function parseCursor(cursor: string): { at: Date; id: Types.ObjectId } {
  const match = /^(\d{1,15})_([a-f\d]{24})$/i.exec(cursor);
  if (!match) throw new DomainError("invalid_input", "That page link is no longer valid.");
  return { at: new Date(Number(match[1])), id: new Types.ObjectId(match[2]) };
}

function monthRange(month: string): { $gte: Date; $lt: Date } {
  const [year, index] = month.split("-").map(Number);
  const next = index === 12 ? `${year! + 1}-01` : `${year}-${String(index! + 1).padStart(2, "0")}`;
  return trusted({
    $gte: istDateTimeToDate(`${month}-01`, "00:00"),
    $lt: istDateTimeToDate(`${next}-01`, "00:00"),
  });
}

/** Names and titles for a page of bookings, fetched in one batch. */
async function describeBookings(bookings: BookingDoc[], viewer: AuthenticatedUser): Promise<BookingListItem[]> {
  const userIds = bookings.flatMap((booking) => [booking.artistId, booking.clientId]);
  const gigIds = bookings.map((booking) => booking.gigId).filter(Boolean);
  const inquiryIds = bookings.map((booking) => booking.inquiryId).filter(Boolean);
  const [users, profiles, gigs, inquiries] = await Promise.all([
    UserModel.find({ _id: trusted({ $in: userIds }) }).select("name").lean().exec(),
    ArtistProfileModel.find({ userId: trusted({ $in: userIds }) }).select("userId displayName").lean().exec(),
    GigModel.find({ _id: trusted({ $in: gigIds }) }).select("title").lean().exec(),
    InquiryModel.find({ _id: trusted({ $in: inquiryIds }) }).select("eventTitle").lean().exec(),
  ]);
  const names = new Map(users.map((user) => [String(user._id), String(user.name)]));
  const stageNames = new Map(profiles.map((profile) => [String(profile.userId), String(profile.displayName)]));
  const titles = new Map<string, string>([
    ...gigs.map((gig) => [String(gig._id), String(gig.title)] as const),
    ...inquiries.map((inquiry) => [String(inquiry._id), String(inquiry.eventTitle)] as const),
  ]);

  return bookings.map((booking) => {
    const viewerRole: MarketplaceRole = String(booking.artistId) === viewer.id ? "artist" : "client";
    const artistId = String(booking.artistId);
    const otherPartyName = viewerRole === "artist"
      ? names.get(String(booking.clientId))
      : stageNames.get(artistId) ?? names.get(artistId);
    const fees = booking.feeSnapshot;
    return {
      id: String(booking._id),
      isSample: false,
      title: titles.get(String(booking.gigId)) ?? titles.get(String(booking.inquiryId)) ?? "Marketplace booking",
      status: booking.status as BookingLifecycleStatus,
      paymentStatus: booking.paymentStatus as PaymentStatus,
      viewerRole,
      otherPartyName: otherPartyName ?? "Cultgig member",
      eventDate: String(booking.eventDate),
      eventTime: String(booking.eventTime ?? ""),
      city: String(booking.city),
      amountPaise: Number((viewerRole === "client" ? fees?.clientTotalPaise : fees?.artistPayoutPaise) ?? 0),
      paymentDueAt: booking.status === "awaiting_payment" ? iso(booking.awaitingPaymentUntil) : null,
      completionDueAt: booking.status === "completion_pending" ? iso(booking.completionDueAt) : null,
    };
  });
}

export async function listMyBookings(
  user: AuthenticatedUser,
  filters: BookingListFilters = {},
): Promise<BookingPage> {
  const userId = new Types.ObjectId(user.id);
  const ownership = filters.role === "artist"
    ? { artistId: userId }
    : filters.role === "client"
      ? { clientId: userId }
      : { $or: [{ artistId: userId }, { clientId: userId }] };
  const statuses = filters.status === undefined ? [] : [filters.status].flat();
  // History reads newest first; everything still ahead reads soonest first.
  const direction = !filters.month && statuses.length && statuses.every((status) => PAST_STATUSES.includes(status))
    ? -1
    : 1;
  const conditions: Record<string, unknown>[] = [ownership];
  if (statuses.length) conditions.push({ status: trusted({ $in: statuses }) });
  if (filters.month) conditions.push({ eventStartsAt: monthRange(filters.month) });
  if (filters.cursor) {
    const { at, id } = parseCursor(filters.cursor);
    const after = direction === 1 ? "$gt" : "$lt";
    conditions.push({ $or: [{ eventStartsAt: trusted({ [after]: at }) }, { eventStartsAt: at, _id: trusted({ [after]: id }) }] });
  }

  const [found, totals] = await Promise.all([
    BookingModel.find({ $and: conditions })
      .sort({ eventStartsAt: direction, _id: direction })
      .limit(PAGE_SIZE + 1)
      .exec(),
    BookingModel.aggregate<{ _id: BookingLifecycleStatus; count: number }>([
      { $match: ownership },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]).exec(),
  ]);
  const page = found.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return {
    items: await describeBookings(page, user),
    nextCursor: found.length > PAGE_SIZE && last ? `${last.eventStartsAt.valueOf()}_${String(last._id)}` : null,
    counts: Object.fromEntries(totals.map((row) => [row._id, row.count])),
  };
}

export async function getBooking(
  user: AuthenticatedUser,
  bookingId: string,
  now = new Date(),
): Promise<BookingDetails> {
  const booking: BookingDoc | null = await BookingModel.findById(new Types.ObjectId(bookingId)).exec();
  if (!booking) throw new DomainError("not_found", "Booking not found.");
  const role = participantRole(user, booking);
  const otherId = role === "artist" ? booking.clientId : booking.artistId;
  const status = booking.status as BookingLifecycleStatus;

  const [[summary], conversations, other, artistProfile, gig, inquiry, offer, report] = await Promise.all([
    describeBookings([booking], user),
    ConversationModel.find(bookingConversationFilter(booking)).select("context contactsUnlocked").lean().exec(),
    UserModel.findById(otherId).select("email contactPhone status").lean().exec(),
    ArtistProfileModel.findOne({ userId: booking.artistId }).select("slug").lean().exec(),
    booking.gigId ? GigModel.findById(booking.gigId).select("durationHours deliverables").lean().exec() : null,
    booking.inquiryId ? InquiryModel.findById(booking.inquiryId).select("duration").lean().exec() : null,
    OfferModel.findOne({ bookingId: booking._id, status: "accepted" }).select("version").lean().exec(),
    ReportModel.exists({
      reporterId: new Types.ObjectId(user.id),
      targetType: "booking",
      targetId: booking._id,
      status: "open",
    }),
  ]);

  const history = [...(booking.statusHistory ?? [])];
  const actorIds = history.map((entry) => entry.actorId).filter(Boolean);
  const actors = actorIds.length
    ? await UserModel.find({ _id: trusted({ $in: actorIds }) }).select("name clerkUserId").lean().exec()
    : [];
  const actorsById = new Map(actors.map((actor) => [String(actor._id), actor]));

  const unlocked = conversations.some((conversation) => conversation.contactsUnlocked === true);
  const conversation = conversations.find((entry) => String(entry.context?.refId) === String(booking._id))
    ?? conversations[0];
  const fees = booking.feeSnapshot;

  return {
    ...summary!,
    conversationId: conversation ? String(conversation._id) : null,
    artistSlug: artistProfile?.slug ?? "",
    money: {
      agreedPaise: Number(booking.agreedPaise ?? 0),
      feePaise: Number((role === "client" ? fees?.clientFeePaise : fees?.artistCommissionPaise) ?? 0),
      netPaise: summary!.amountPaise,
    },
    offerVersion: offer?.version ?? null,
    duration: gig?.durationHours ? `${gig.durationHours} hours` : String(inquiry?.duration ?? ""),
    deliverables: String(gig?.deliverables ?? ""),
    inclusions: [],
    exclusions: [],
    cancellationTerms: "",
    cancellationReason: booking.cancelReason || null,
    timeline: history.map((entry, index) => {
      const actor = actorsById.get(String(entry.actorId));
      return {
        id: `${String(booking._id)}-${index}`,
        status: entry.status as BookingLifecycleStatus,
        actorUserId: actor?.clerkUserId ?? null,
        actorName: actor?.name ?? "Cultgig",
        note: entry.note ?? "",
        createdAt: entry.at.toISOString(),
      };
    }),
    contact: canRevealContacts(status, unlocked) && other && other.status !== "deleted"
      ? { email: other.email, phone: other.contactPhone || null }
      : null,
    problemReported: Boolean(report),
    actions: bookingActions(
      { status, eventDate: String(booking.eventDate), eventStartsAt: booking.eventStartsAt },
      role,
      now,
      { enforceEventTiming: true },
    ),
  };
}

import { trusted } from "../../lib/db";
import { Types, type PipelineStage } from "mongoose";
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
import { participantRole } from "./lifecycle";

/** A booking as the aggregates below return it: plain fields, plus the related rows they joined in. */
type BookingRow = Record<string, any> & { _id: Types.ObjectId; artistId: Types.ObjectId; clientId: Types.ObjectId };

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

/**
 * The names and titles a booking is shown with, joined in the same command as the booking itself.
 * One aggregate costs one database operation however many collections it reads; four separate
 * lookups cost four.
 */
const joinNames = (): PipelineStage[] => [
  { $lookup: { from: UserModel.collection.name, localField: "clientId", foreignField: "_id", pipeline: [{ $project: { name: 1, email: 1, contactPhone: 1, status: 1 } }], as: "clientRow" } },
  { $lookup: { from: UserModel.collection.name, localField: "artistId", foreignField: "_id", pipeline: [{ $project: { name: 1, email: 1, contactPhone: 1, status: 1 } }], as: "artistRow" } },
  { $lookup: { from: ArtistProfileModel.collection.name, localField: "artistId", foreignField: "userId", pipeline: [{ $project: { displayName: 1, slug: 1 } }], as: "profileRow" } },
  { $lookup: { from: GigModel.collection.name, localField: "gigId", foreignField: "_id", pipeline: [{ $project: { title: 1, durationHours: 1, deliverables: 1 } }], as: "gigRow" } },
  { $lookup: { from: InquiryModel.collection.name, localField: "inquiryId", foreignField: "_id", pipeline: [{ $project: { eventTitle: 1, duration: 1 } }], as: "inquiryRow" } },
];

function describeRow(booking: BookingRow, viewer: AuthenticatedUser): BookingListItem {
  const viewerRole: MarketplaceRole = String(booking.artistId) === viewer.id ? "artist" : "client";
  const clientName = booking.clientRow?.[0]?.name;
  const artistName = booking.profileRow?.[0]?.displayName ?? booking.artistRow?.[0]?.name;
  const otherPartyName = viewerRole === "artist" ? clientName : artistName;
  const fees = booking.feeSnapshot;
  return {
    id: String(booking._id),
    isSample: false,
    title: booking.gigRow?.[0]?.title ?? booking.inquiryRow?.[0]?.eventTitle ?? "Marketplace booking",
    status: booking.status as BookingLifecycleStatus,
    paymentStatus: booking.paymentStatus as PaymentStatus,
    viewerRole,
    otherPartyName: otherPartyName ? String(otherPartyName) : "Cultgig member",
    eventDate: String(booking.eventDate),
    eventTime: String(booking.eventTime ?? ""),
    city: String(booking.city),
    amountPaise: Number((viewerRole === "client" ? fees?.clientTotalPaise : fees?.artistPayoutPaise) ?? 0),
    paymentDueAt: booking.status === "awaiting_payment" ? iso(booking.awaitingPaymentUntil) : null,
    completionDueAt: booking.status === "completion_pending" ? iso(booking.completionDueAt) : null,
  };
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
    BookingModel.aggregate<BookingRow>([
      { $match: { $and: conditions } },
      { $sort: { eventStartsAt: direction, _id: direction } },
      { $limit: PAGE_SIZE + 1 },
      ...joinNames(),
    ]).exec(),
    BookingModel.aggregate<{ _id: BookingLifecycleStatus; count: number }>([
      { $match: ownership },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]).exec(),
  ]);
  const page = found.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return {
    items: page.map((booking) => describeRow(booking, user)),
    nextCursor: found.length > PAGE_SIZE && last ? `${last.eventStartsAt.valueOf()}_${String(last._id)}` : null,
    counts: Object.fromEntries(totals.map((row) => [row._id, row.count])),
  };
}

export async function getBooking(
  user: AuthenticatedUser,
  bookingId: string,
  now = new Date(),
): Promise<BookingDetails> {
  const userId = new Types.ObjectId(user.id);
  // Everything the page shows, in one command: the booking and the rows around it.
  const [booking] = await BookingModel.aggregate<BookingRow>([
    { $match: { _id: new Types.ObjectId(bookingId) } },
    ...joinNames(),
    { $lookup: { from: OfferModel.collection.name, localField: "_id", foreignField: "bookingId", pipeline: [{ $match: { status: "accepted" } }, { $project: { version: 1 } }, { $limit: 1 }], as: "offerRow" } },
    { $lookup: { from: ReportModel.collection.name, localField: "_id", foreignField: "targetId", pipeline: [{ $match: { reporterId: userId, targetType: "booking", status: "open" } }, { $project: { _id: 1 } }, { $limit: 1 }], as: "reportRow" } },
    {
      // The pair's threads about this booking, its gig or its inquiry (see bookingConversationFilter).
      $lookup: {
        from: ConversationModel.collection.name,
        localField: "artistId",
        foreignField: "participants",
        let: { clientId: "$clientId", refs: [{ $ifNull: ["$_id", null] }, { $ifNull: ["$gigId", null] }, { $ifNull: ["$applicationId", null] }, { $ifNull: ["$inquiryId", null] }] },
        pipeline: [
          { $match: { $expr: { $and: [{ $in: ["$$clientId", "$participants"] }, { $in: ["$context.refId", "$$refs"] }] } } },
          { $project: { context: 1, contactsUnlocked: 1 } },
        ],
        as: "conversationRows",
      },
    },
    { $lookup: { from: UserModel.collection.name, localField: "statusHistory.actorId", foreignField: "_id", pipeline: [{ $project: { name: 1, clerkUserId: 1 } }], as: "actorRows" } },
  ]).exec();
  if (!booking) throw new DomainError("not_found", "Booking not found.");
  const role = participantRole(user, booking as never);
  const other = (role === "artist" ? booking.clientRow : booking.artistRow)?.[0];
  const status = booking.status as BookingLifecycleStatus;
  const summary = describeRow(booking, user);
  const gig = booking.gigRow?.[0];
  const inquiry = booking.inquiryRow?.[0];
  const offer = booking.offerRow?.[0];
  const artistProfile = booking.profileRow?.[0];

  const history: { status: string; actorId?: Types.ObjectId; note?: string; at: Date }[] = [...(booking.statusHistory ?? [])];
  const actorsById = new Map<string, { name?: string; clerkUserId?: string }>(
    (booking.actorRows ?? []).map((actor: { _id: Types.ObjectId; name?: string; clerkUserId?: string }) => [String(actor._id), actor]),
  );

  const conversations: { _id: Types.ObjectId; context?: { refId?: unknown }; contactsUnlocked?: boolean }[] = booking.conversationRows ?? [];
  const unlocked = conversations.some((conversation) => conversation.contactsUnlocked === true);
  const conversation = conversations.find((entry) => String(entry.context?.refId) === String(booking._id))
    ?? conversations[0];
  const fees = booking.feeSnapshot;

  return {
    ...summary,
    conversationId: conversation ? String(conversation._id) : null,
    artistSlug: artistProfile?.slug ?? "",
    money: {
      agreedPaise: Number(booking.agreedPaise ?? 0),
      feePaise: Number((role === "client" ? fees?.clientFeePaise : fees?.artistCommissionPaise) ?? 0),
      netPaise: summary.amountPaise,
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
    problemReported: Boolean(booking.reportRow?.length),
    actions: bookingActions(
      { status, eventDate: String(booking.eventDate), eventStartsAt: booking.eventStartsAt },
      role,
      now,
      { enforceEventTiming: true },
    ),
  };
}

import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import { normaliseContactPhone } from "../../../../src/domain/phone";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  ApplicationModel,
  ArtistProfileModel,
  AvailabilityRuleModel,
  BlockedDateModel,
  BookingModel,
  ConversationModel,
  DisputeModel,
  GigModel,
  InquiryModel,
  MediaAssetModel,
  MessageModel,
  MessageOriginalModel,
  NotificationModel,
  OfferModel,
  PaymentModel,
  PayoutMethodModel,
  PayoutModel,
  PortfolioItemModel,
  RefundModel,
  ReportModel,
  BlockModel,
  ReviewModel,
  SavedGigModel,
  ServiceModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";

export async function setContactPhone(user: AuthenticatedUser, phone?: string): Promise<{ contactPhone: string }> {
  const contactPhone = normaliseContactPhone(phone);
  const updated = await UserModel.updateOne(
    { _id: new Types.ObjectId(user.id), status: "active" },
    { $set: { contactPhone } },
  ).exec();
  if (!updated.matchedCount) throw new DomainError("not_found", "Account not found.");
  return { contactPhone };
}

/** Per section, so one export can never read without bound. */
const LIMIT = 1_000;

type Row = Record<string, unknown> & { _id: Types.ObjectId };

/**
 * The caller's own data. Every section names the fields it returns, so a field added to a model later
 * is not exported by accident. Shared records (bookings, inquiries, reviews received) leave out who
 * the other person is and what they wrote privately.
 */
export async function exportMyData(user: AuthenticatedUser, now = new Date()): Promise<Record<string, unknown>> {
  const userId = new Types.ObjectId(user.id);
  const truncated: string[] = [];

  const read = async (
    section: string,
    model: { find: (filter: Record<string, unknown>) => any },
    filter: Record<string, unknown>,
    fields: string,
  ): Promise<Row[]> => {
    const rows = await model.find(filter).select(fields).sort({ _id: -1 }).limit(LIMIT + 1).lean().exec() as Row[];
    if (rows.length > LIMIT) truncated.push(section);
    return rows.slice(0, LIMIT);
  };

  const account = await UserModel.findById(userId)
    .select("name email city contactPhone avatarUrl roles activeRole consents notificationPrefs onboarding clientProfile strikes createdAt -_id")
    .lean()
    .exec();
  if (!account) throw new DomainError("not_found", "Account not found.");
  const profile = await ArtistProfileModel.findOne({ userId })
    .select("slug displayName tagline bio primaryCategory secondaryCategories city state serviceCities travelRadiusKm travel artistFormat equipmentNotes languages experienceYears socials avatar cover quickAnswers status publishedAt ratingAvg ratingCount completedBookings createdAt")
    .lean()
    .exec();
  const own = profile ? { artistId: profile._id } : null;
  const mine = <T>(load: (filter: { artistId: unknown }) => Promise<T[]>): Promise<T[]> => (own ? load(own) : Promise.resolve([]));

  const [services, portfolio, availability, blockedDates, savedGigs, applications, inquiriesReceived] = await Promise.all([
    mine((f) => read("services", ServiceModel, f, "title category description basePricePaise unit inclusions addOns travelFeePaise isActive createdAt")),
    mine((f) => read("portfolio", PortfolioItemModel, f, "kind url title caption status createdAt")),
    mine((f) => read("availability", AvailabilityRuleModel, f, "weekly leadTimeDays maxBookingsPerDay")),
    mine((f) => read("blockedDates", BlockedDateModel, f, "date reason")),
    mine((f) => read("savedGigs", SavedGigModel, f, "gigId createdAt")),
    mine((f) => read("applications", ApplicationModel, f, "gigId coverNote quotePaise status createdAt")),
    // The client wrote these; only what identifies the request is included.
    mine((f) => read("inquiriesReceived", InquiryModel, f, "eventTitle eventDate city status createdAt")),
  ]);

  const [gigs, inquiriesSent, bookings, conversations, media, notifications, reviewsWritten, reviewsReceived, payouts, payoutMethod, reports, disputes] = await Promise.all([
    read("gigs", GigModel, { clientId: userId }, "title category description city venueType venueArea eventDate startTime budgetMinPaise budgetMaxPaise requirements status createdAt"),
    read("inquiriesSent", InquiryModel, { clientId: userId }, "eventTitle eventType eventDate eventTime city venue duration requirements budgetPaise message status createdAt"),
    read("bookings", BookingModel, { $or: [{ clientId: userId }, { artistId: userId }] }, "clientId status eventDate eventTime city agreedPaise feeSnapshot cancelledBy cancelReason statusHistory createdAt completedAt"),
    read("conversations", ConversationModel, { participants: userId }, "_id"),
    read("media", MediaAssetModel, { ownerId: userId, status: trusted({ $in: ["pending", "linked"] }) }, "purpose url resourceType bytes status createdAt"),
    // Titles and bodies can quote other people, so only the fact of each notification is listed.
    read("notifications", NotificationModel, { userId }, "type readAt createdAt"),
    read("reviewsWritten", ReviewModel, { clientId: userId }, "bookingId rating text status createdAt"),
    read("reviewsReceived", ReviewModel, { artistId: userId }, "rating text artistReply status createdAt"),
    read("payouts", PayoutModel, { artistId: userId }, "bookingId amountPaise status utr paidAt createdAt"),
    PayoutMethodModel.findOne({ userId }).select("kind masked updatedAt -_id").lean().exec(),
    read("reports", ReportModel, { reporterId: userId, automatic: trusted({ $ne: true }) }, "targetType reason details status createdAt"),
    read("blocks", BlockModel, { blockerId: userId }, "blockedId createdAt"),
    read("disputes", DisputeModel, { "statements.userId": userId }, "bookingId openedBy reason statements status decision createdAt"),
  ]);
  const applicationsReceived = gigs.length
    ? await read(
      "applicationsReceived",
      ApplicationModel,
      { gigId: trusted({ $in: gigs.map((gig) => gig._id) }) },
      "gigId status quotePaise createdAt",
    )
    : [];

  const bookedAsClient = new Set(bookings.filter((row) => String(row.clientId) === user.id).map((row) => String(row._id)));
  const asClientIds = bookings.filter((row) => bookedAsClient.has(String(row._id))).map((row) => row._id);
  const [messages, offers, payments, refunds] = await Promise.all([
    read("messages", MessageModel, { senderId: userId, conversationId: trusted({ $in: conversations.map((row) => row._id) }) }, "conversationId body createdAt"),
    read("offers", OfferModel, { bookingId: trusted({ $in: bookings.map((row) => row._id) }) }, "bookingId fromRole amountPaise message status createdAt"),
    read("payments", PaymentModel, { bookingId: trusted({ $in: asClientIds }) }, "bookingId amountPaise capturedPaise refundedPaise status razorpayPaymentId createdAt"),
    read("refunds", RefundModel, { bookingId: trusted({ $in: asClientIds }) }, "bookingId amountPaise status createdAt"),
  ]);
  const originals = await read("messageOriginals", MessageOriginalModel, { messageId: trusted({ $in: messages.map((row) => row._id) }) }, "+body messageId");
  const typed = new Map(originals.map((row) => [String(row.messageId), row.body]));

  return {
    exportedAt: now.toISOString(),
    account,
    artistProfile: profile,
    services,
    portfolio,
    availability,
    blockedDates,
    savedGigs,
    applications,
    applicationsReceived,
    gigs,
    inquiriesSent,
    inquiriesReceived,
    bookings: bookings.map((row) => {
      const role = bookedAsClient.has(String(row._id)) ? "client" : "artist";
      const fees = row.feeSnapshot as Record<string, number>;
      const history = row.statusHistory as { status: string; actorId: unknown; note: string; at: Date }[];
      return {
        id: String(row._id),
        myRole: role,
        status: row.status,
        eventDate: row.eventDate,
        eventTime: row.eventTime,
        city: row.city,
        agreedPaise: row.agreedPaise,
        ...(role === "client"
          ? { clientFeePaise: fees.clientFeePaise, clientTotalPaise: fees.clientTotalPaise }
          : { commissionPaise: fees.artistCommissionPaise, payoutPaise: fees.artistPayoutPaise }),
        ...(row.cancelledBy === role ? { myCancelReason: row.cancelReason } : {}),
        history: history.map((step) => ({
          status: step.status,
          at: step.at,
          ...(String(step.actorId) === user.id && step.note ? { myNote: step.note } : {}),
        })),
        createdAt: row.createdAt,
        completedAt: row.completedAt,
      };
    }),
    offersSent: offers.filter((row) => row.fromRole === (bookedAsClient.has(String(row.bookingId)) ? "client" : "artist")),
    messagesSent: messages.map((row) => ({
      conversationId: String(row.conversationId),
      body: row.body,
      ...(typed.has(String(row._id)) ? { asTyped: typed.get(String(row._id)) } : {}),
      createdAt: row.createdAt,
    })),
    payments,
    refunds,
    payouts,
    payoutMethod,
    reviewsWritten,
    reviewsReceived,
    media,
    notifications,
    reports,
    disputes: disputes.map((row) => ({
      bookingId: String(row.bookingId),
      status: row.status,
      decision: row.decision,
      ...(String(row.openedBy) === user.id ? { myReason: row.reason } : {}),
      myStatements: (row.statements as { userId: unknown; details: string; at: Date; evidence: { url: string }[] }[])
        .filter((statement) => String(statement.userId) === user.id)
        .map((statement) => ({ details: statement.details, at: statement.at, evidence: statement.evidence.map((item) => item.url) })),
    })),
    truncated,
  };
}

import { trusted } from "../../lib/db";
import { startSession, Types, type ClientSession } from "mongoose";
import {
  DAILY_INQUIRY_LIMIT,
  INQUIRY_DECLINE_REASONS,
  INQUIRY_EXPIRY_DAYS,
  recordReplySample,
  type InquiryDeclineReason,
} from "../../../../src/domain/inquiries";
import { availabilityData } from "../availability/actions";
import { istDateOnly, istDateTimeToDate } from "../../../../src/domain/availability";
import { computeBookingFees } from "../../../../src/domain/fees";
import { maskPreBookingMessage } from "../../../../src/domain/masking";
import { formatPaise } from "../../../../src/domain/money";
import { OFFER_EXPIRY_HOURS } from "../../../../src/domain/timers";
import type { InquiryDetails } from "../../../../src/types/marketplace";
import type { ArtistInquiry, InquiryResponseInput, InquiryResponseResult } from "../../../../src/services/backend/types";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  ArtistProfileModel,
  BookingModel,
  ConversationModel,
  InquiryModel,
  InquiryQuotaModel,
  MessageModel,
  MessageOriginalModel,
  OfferModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { notify } from "../notifications";
import { assertNotBlocked, isBlockedBy } from "../safety/blocks";

const DATE_PROBLEMS = {
  past: "The event date has already passed.",
  lead_time: "The event date is sooner than the artist's notice period.",
  weekday_off: "The artist is not available on that weekday.",
  blocked: "The artist has blocked this event date.",
  fully_booked: "The artist is fully booked on this date.",
} as const;

import { CARD_PROJECTION, toCard } from "../search/artistSearch";
import type { ClientInquiry } from "../../../../src/domain/inquiries";

interface CreateInquiryInput {
  artistProfileId: string;
  inquiry: InquiryDetails;
  message: string;
}

async function inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}

function isDuplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function safeMessage(message: string): { body: string; masked: boolean; reasons: string[] } {
  const result = maskPreBookingMessage(message.trim());
  if (!result.body || result.body.length > 2_000) {
    throw new DomainError("invalid_input", "Write a message up to 2,000 characters.");
  }
  return result;
}

async function reserveDailyQuota(clientId: Types.ObjectId, day: string): Promise<void> {
  const filter = { clientId, day };
  await InquiryQuotaModel.updateOne(filter, { $setOnInsert: { ...filter, count: 0 } }, { upsert: true })
    .exec()
    .catch((error: unknown) => { if (!isDuplicateKey(error)) throw error; });
}

async function postMessage(
  conversationId: Types.ObjectId,
  senderId: Types.ObjectId,
  recipientId: Types.ObjectId,
  text: string,
  session: ClientSession,
  masked: { masked: boolean; reasons: string[] } = { masked: false, reasons: [] },
  originalText = text,
) {
  const [message] = await MessageModel.create([{
    conversationId,
    senderId,
    kind: "user",
    body: text,
    flags: { masked: masked.masked, reason: masked.reasons },
  }], { session });
  if (masked.masked) {
    await MessageOriginalModel.create([{ messageId: message!._id, body: originalText }], { session });
  }
  await ConversationModel.updateOne(
    { _id: conversationId },
    {
      $set: { lastMessageAt: message!.createdAt, lastMessagePreview: text.slice(0, 240) },
      $inc: { [`unread.${String(recipientId)}`]: 1 },
    },
    { session },
  ).exec();
  return message!;
}

async function postSystemMessage(
  conversationId: Types.ObjectId,
  recipientId: Types.ObjectId,
  body: string,
  session: ClientSession,
) {
  const [message] = await MessageModel.create([{
    conversationId,
    kind: "system",
    system: true,
    body,
  }], { session });
  await ConversationModel.updateOne(
    { _id: conversationId },
    {
      $set: { lastMessageAt: message!.createdAt, lastMessagePreview: body.slice(0, 240) },
      $inc: { [`unread.${String(recipientId)}`]: 1 },
    },
    { session },
  ).exec();
}

export async function createInquiry(user: AuthenticatedUser, input: CreateInquiryInput, now = new Date()): Promise<string> {
  const clientId = new Types.ObjectId(user.id);
  const profileId = new Types.ObjectId(input.artistProfileId);
  const [profile, client] = await Promise.all([
    ArtistProfileModel.findOne({ _id: profileId, status: "published" })
      .select("_id userId displayName primaryCategory city")
      .lean()
      .exec(),
    UserModel.findOne({ _id: clientId, status: "active" }).select("_id name").lean().exec(),
  ]);
  const unavailable = () => new DomainError("not_found", "This artist isn't accepting inquiries.");
  if (!profile || !client) throw unavailable();
  // A suspended artist and a block look the same from here, so neither is given away.
  if (!(await UserModel.exists({ _id: profile.userId, status: "active" })) || await isBlockedBy(profile.userId, clientId)) {
    throw unavailable();
  }
  if (String(profile.userId) === String(clientId)) {
    throw new DomainError("forbidden", "You can't send an inquiry to your own profile.");
  }
  const content = input.inquiry;
  if (!content.eventTitle.trim() || !content.eventType.trim() || !content.city.trim()) {
    throw new DomainError("invalid_input", "Add the event title, type and city.");
  }
  if (content.eventDate < istDateOnly(now)) {
    throw new DomainError("invalid_input", "The event date can't be in the past.");
  }
  if (content.estimatedBudgetInr !== null
    && (!Number.isFinite(content.estimatedBudgetInr) || content.estimatedBudgetInr < 0 || content.estimatedBudgetInr > 10_000_000)) {
    throw new DomainError("invalid_input", "Enter a valid estimated budget.");
  }
  const budgetMinInr = (content as { budgetMinInr?: number | null }).budgetMinInr ?? null;
  if (budgetMinInr !== null
    && (!Number.isFinite(budgetMinInr) || budgetMinInr < 0 || budgetMinInr > 10_000_000
      || (content.estimatedBudgetInr !== null && budgetMinInr > content.estimatedBudgetInr))) {
    throw new DomainError("invalid_input", "The lowest budget can't be above the highest.");
  }
  if (content.eventTime && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(content.eventTime)) {
    throw new DomainError("invalid_input", "Choose a valid event start time.");
  }
  const originalMessage = input.message.trim();
  if (originalMessage.length < 10 || originalMessage.length > 2_000) {
    throw new DomainError("invalid_input", "Write a message between 10 and 2,000 characters.");
  }
  const maskedMessage = safeMessage(originalMessage);
  const artistUserId = new Types.ObjectId(profile.userId);
  const availability = await availabilityData(profile._id, artistUserId, {
    from: content.eventDate,
    to: content.eventDate,
  });
  const dateStatus = availability.dates[0];
  if (!dateStatus?.available) {
    const reason = dateStatus?.reason ?? "blocked";
    throw new DomainError("conflict", DATE_PROBLEMS[reason]);
  }

  const day = istDateOnly(now);
  await reserveDailyQuota(clientId, day);
  const expiresAt = new Date(now.valueOf() + INQUIRY_EXPIRY_DAYS * 86_400_000);
  const budgetPaise = content.estimatedBudgetInr === null
    ? undefined
    : Math.round(content.estimatedBudgetInr * 100);

  try {
    return await inTransaction(async (session) => {
      const existing = await InquiryModel.findOne({
        artistId: profile._id,
        clientId,
        status: "open",
      }).session(session).exec();
      if (existing && existing.expiresAt.valueOf() > now.valueOf()) {
        throw new DomainError("duplicate", "You already have an open inquiry with this artist.");
      }
      if (existing) {
        existing.status = "expired";
        await existing.save({ session });
      }

      const quota = await InquiryQuotaModel.updateOne(
        { clientId, day, count: trusted({ $lt: DAILY_INQUIRY_LIMIT }) },
        { $inc: { count: 1 } },
        { session },
      ).exec();
      if (!quota.modifiedCount) {
        throw new DomainError("rate_limited", `You can send up to ${DAILY_INQUIRY_LIMIT} inquiries a day.`);
      }

      const [inquiry] = await InquiryModel.create([{
        artistId: profile._id,
        clientId,
        eventTitle: content.eventTitle.trim(),
        eventType: content.eventType.trim(),
        eventDate: content.eventDate,
        eventTime: content.eventTime.trim(),
        city: content.city.trim(),
        venue: content.venue.trim(),
        duration: content.duration.trim(),
        requirements: content.requirements.trim(),
        ...(budgetPaise === undefined ? {} : { budgetPaise }),
        ...(budgetMinInr === null ? {} : { budgetMinPaise: Math.round(budgetMinInr * 100) }),
        message: maskedMessage.body,
        status: "open",
        expiresAt,
      }], { session });
      const [conversation] = await ConversationModel.create([{
        participants: [clientId, artistUserId],
        context: { type: "inquiry", refId: inquiry!._id },
      }], { session });
      await postMessage(
        conversation!._id,
        clientId,
        artistUserId,
        maskedMessage.body,
        session,
        { masked: maskedMessage.masked, reasons: maskedMessage.reasons },
        originalMessage,
      );
      await notify({
        userId: String(artistUserId),
        type: "message",
        title: `New inquiry from ${client.name}`.slice(0, 160),
        body: `${content.eventTitle.trim()} · ${content.city.trim()}`.slice(0, 1_000),
        link: `/artist/applications?tab=inquiries`,
        dedupeKey: `inquiry:${String(inquiry!._id)}:created`,
        session,
      });
      return String(conversation!._id);
    });
  } catch (error) {
    if (isDuplicateKey(error)) {
      throw new DomainError("duplicate", "You already have an open inquiry with this artist.");
    }
    throw error;
  }
}

export async function listMyInquiries(user: AuthenticatedUser, now = new Date()): Promise<ArtistInquiry[]> {
  const profile = await ArtistProfileModel.findOne({ userId: new Types.ObjectId(user.id) })
    .select("_id")
    .lean()
    .exec();
  if (!profile) throw new DomainError("not_found", "Your artist profile could not be found.");
  const inquiries = await InquiryModel.find({
    artistId: profile._id,
    status: "open",
    expiresAt: trusted({ $gt: now }),
  }).sort({ createdAt: 1, _id: 1 }).limit(100).lean().exec();
  if (!inquiries.length) return [];
  const ids = inquiries.map((inquiry) => inquiry._id);
  const clientIds = [...new Map(inquiries.map((inquiry) => [String(inquiry.clientId), inquiry.clientId])).values()];
  const [clients, conversations] = await Promise.all([
    UserModel.find({ _id: trusted({ $in: clientIds }), status: "active" }).select("_id name").lean().exec(),
    ConversationModel.find({ "context.type": "inquiry", "context.refId": trusted({ $in: ids }) }).select("_id context.refId").lean().exec(),
  ]);
  const clientNames = new Map(clients.map((client) => [String(client._id), client.name.split(/\s+/)[0] ?? "Client"]));
  const conversationIds = new Map(conversations.map((conversation) => [String(conversation.context.refId), String(conversation._id)]));
  return inquiries.flatMap((inquiry): ArtistInquiry[] => {
    const conversationId = conversationIds.get(String(inquiry._id));
    if (!conversationId) return [];
    return [{
      id: String(inquiry._id),
      conversationId,
      clientDisplayName: clientNames.get(String(inquiry.clientId)) ?? "Client",
      eventTitle: inquiry.eventTitle,
      eventType: inquiry.eventType,
      eventDate: inquiry.eventDate,
      eventTime: inquiry.eventTime,
      city: inquiry.city,
      venue: inquiry.venue,
      duration: inquiry.duration,
      requirements: inquiry.requirements,
      budgetPaise: inquiry.budgetPaise ?? null,
      message: inquiry.message,
      createdAt: inquiry.createdAt.toISOString(),
      expiresAt: inquiry.expiresAt.toISOString(),
    }];
  });
}

/** The caller's own inquiries, newest first, each with the artist's public card. */
export async function listMyInquiriesAsClient(user: AuthenticatedUser, now = new Date()): Promise<ClientInquiry[]> {
  const inquiries = await InquiryModel.find({ clientId: new Types.ObjectId(user.id) })
    .sort({ createdAt: -1, _id: -1 })
    .limit(100)
    .lean()
    .exec();
  if (!inquiries.length) return [];
  const [profiles, bookings] = await Promise.all([
    ArtistProfileModel.find({ _id: trusted({ $in: [...new Set(inquiries.map((inquiry) => String(inquiry.artistId)))].map((id) => new Types.ObjectId(id)) }) })
      .select(CARD_PROJECTION)
      .lean()
      .exec(),
    BookingModel.find({ inquiryId: trusted({ $in: inquiries.map((inquiry) => inquiry._id) }) }).select("_id inquiryId").lean().exec(),
  ]);
  // An inquiry's conversation moves to its booking once the artist sends an offer.
  const bookingByInquiry = new Map(bookings.map((booking) => [String(booking.inquiryId), booking._id]));
  const refs = inquiries.map((inquiry) => bookingByInquiry.get(String(inquiry._id)) ?? inquiry._id);
  const conversations = await ConversationModel.find({ "context.refId": trusted({ $in: refs }) }).select("_id context.refId").lean().exec();
  const cards = new Map(profiles.map((profile: Record<string, any>) => [String(profile._id), toCard(profile, undefined)]));
  const byRef = new Map(conversations.map((conversation) => [String(conversation.context.refId), String(conversation._id)]));
  const conversationIds = new Map(inquiries.map((inquiry) => [String(inquiry._id), byRef.get(String(bookingByInquiry.get(String(inquiry._id)) ?? inquiry._id))]));
  return inquiries.flatMap((inquiry): ClientInquiry[] => {
    const artist = cards.get(String(inquiry.artistId));
    const conversationId = conversationIds.get(String(inquiry._id));
    if (!artist || !conversationId) return [];
    return [{
      id: String(inquiry._id),
      conversationId,
      status: inquiry.status === "open" && inquiry.expiresAt.valueOf() <= now.valueOf() ? "expired" : inquiry.status,
      eventTitle: inquiry.eventTitle,
      eventDate: inquiry.eventDate,
      city: inquiry.city,
      createdAt: inquiry.createdAt.toISOString(),
      expiresAt: inquiry.expiresAt.toISOString(),
      artist,
    }];
  });
}

function validatedResponse(input: InquiryResponseInput): InquiryResponseInput {
  if (input.kind === "send_offer"
    && (!Number.isInteger(input.amountPaise) || input.amountPaise < 100 || input.amountPaise > 1_000_000_000)) {
    throw new DomainError("invalid_input", "Enter an offer from ₹1 to ₹1 crore.");
  }
  if (input.kind === "send_offer" && input.validityHours !== undefined && ![24, 48, 72].includes(input.validityHours)) {
    throw new DomainError("invalid_input", "Choose an offer validity of 24, 48, or 72 hours.");
  }
  if (input.kind === "decline" && !Object.hasOwn(INQUIRY_DECLINE_REASONS, input.declineReason)) {
    throw new DomainError("invalid_input", "Choose a reason for declining this inquiry.");
  }
  if (!input.message.trim() || input.message.trim().length > 2_000) {
    throw new DomainError("invalid_input", "Add a message up to 2,000 characters.");
  }
  return input;
}

async function recordFirstReply(
  profileId: Types.ObjectId,
  inquiryCreatedAt: Date,
  now: Date,
  session: ClientSession,
): Promise<void> {
  const profile = await ArtistProfileModel.findById(profileId).session(session).exec();
  if (!profile) throw new DomainError("not_found", "Your artist profile could not be found.");
  const previous = profile.responseStats?.recentReplyMinutes ?? [];
  const stats = recordReplySample(previous, (now.valueOf() - inquiryCreatedAt.valueOf()) / 60_000);
  profile.responseStats = {
    medianReplyMinutes: stats.medianReplyMinutes,
    recentReplyMinutes: stats.samples,
  };
  await profile.save({ session });
}

export async function respondToInquiry(
  user: AuthenticatedUser,
  unvalidatedInput: InquiryResponseInput,
  now = new Date(),
): Promise<InquiryResponseResult> {
  const input = validatedResponse(unvalidatedInput);
  const artistUserId = new Types.ObjectId(user.id);
  const profile = await ArtistProfileModel.findOne({ userId: artistUserId }).select("_id").lean().exec();
  if (!profile) throw new DomainError("not_found", "Your artist profile could not be found.");
  const inquiry = await InquiryModel.findOne({
    _id: new Types.ObjectId(input.inquiryId),
    artistId: profile._id,
    status: "open",
    expiresAt: trusted({ $gt: now }),
  }).lean().exec();
  if (!inquiry) throw new DomainError("not_found", "This inquiry isn't available.");

  if (input.kind === "send_offer") {
    if (!inquiry.eventTime) {
      throw new DomainError("invalid_input", "Ask the client for a start time before sending an offer.");
    }
    const availability = await availabilityData(profile._id, artistUserId, {
      from: inquiry.eventDate,
      to: inquiry.eventDate,
    });
    const dateStatus = availability.dates[0];
    if (!dateStatus?.available) {
      const reason = dateStatus?.reason ?? "blocked";
      throw new DomainError("conflict", DATE_PROBLEMS[reason]);
    }
  }

  await assertNotBlocked(artistUserId, inquiry.clientId);
  const maskedMessage = safeMessage(input.message);
  const client = await UserModel.findOne({ _id: inquiry.clientId, status: "active" }).select("_id name").lean().exec();
  if (!client) throw new DomainError("not_found", "This inquiry isn't available.");
  const conversation = await ConversationModel.findOne({
    participants: trusted({ $all: [artistUserId, inquiry.clientId] }),
    "context.type": "inquiry",
    "context.refId": inquiry._id,
  }).select("_id").lean().exec();
  if (!conversation) throw new DomainError("not_found", "This inquiry conversation isn't available.");

  return inTransaction(async (session) => {
    const currentInquiry = await InquiryModel.findOne({
      _id: inquiry._id,
      artistId: profile._id,
      status: "open",
      expiresAt: trusted({ $gt: now }),
    }).session(session).exec();
    if (!currentInquiry) throw new DomainError("not_found", "This inquiry isn't available.");
    const currentConversation = await ConversationModel.findOne({ _id: conversation._id }).session(session).exec();
    if (!currentConversation) throw new DomainError("not_found", "This inquiry conversation isn't available.");
    const firstReply = !currentInquiry.firstRespondedAt;
    if (firstReply) {
      currentInquiry.firstRespondedAt = now;
      await recordFirstReply(profile._id, currentInquiry.createdAt, now, session);
    }

    let bookingId: string | undefined;
    let notificationTitle: string;
    if (input.kind === "send_offer") {
      const fees = computeBookingFees(input.amountPaise);
      const [booking] = await BookingModel.create([{
        artistId: artistUserId,
        clientId: currentInquiry.clientId,
        inquiryId: currentInquiry._id,
        status: "proposal_received",
        eventDate: currentInquiry.eventDate,
        eventTime: currentInquiry.eventTime,
        eventStartsAt: istDateTimeToDate(currentInquiry.eventDate, currentInquiry.eventTime),
        city: currentInquiry.city,
        agreedPaise: input.amountPaise,
        feeSnapshot: fees,
      }], { session });
      const [offer] = await OfferModel.create([{
        bookingId: booking!._id,
        version: 1,
        fromRole: "artist",
        amountPaise: input.amountPaise,
        message: maskedMessage.body,
        status: "pending",
        expiresAt: new Date(now.valueOf() + (input.validityHours ?? OFFER_EXPIRY_HOURS) * 3_600_000),
      }], { session });
      void offer;
      currentInquiry.status = "offer_sent";
      bookingId = String(booking!._id);
      currentConversation.context = { type: "booking", refId: booking!._id };
      notificationTitle = "You received an offer";
    } else if (input.kind === "decline") {
      currentInquiry.status = "declined";
      currentInquiry.declineReason = input.declineReason;
      notificationTitle = "An artist responded to your inquiry";
    } else {
      notificationTitle = "You have a new message";
    }
    await currentInquiry.save({ session });
    await currentConversation.save({ session });
    if (input.kind === "send_offer") {
      await postSystemMessage(
        currentConversation._id,
        currentInquiry.clientId,
        `Artist sent an offer for ${formatPaise(input.amountPaise)}.`,
        session,
      );
    }
    const posted = await postMessage(
      currentConversation._id,
      artistUserId,
      currentInquiry.clientId,
      maskedMessage.body,
      session,
      { masked: maskedMessage.masked, reasons: maskedMessage.reasons },
      input.message,
    );
    if (input.kind === "send_offer") {
      await notify({
        userId: String(currentInquiry.clientId),
        type: "offer_received",
        title: notificationTitle,
        body: `Offer ${formatPaise(input.amountPaise)} · ${currentInquiry.eventTitle}`.slice(0, 1_000),
        link: `/messages/${String(currentConversation._id)}`,
        dedupeKey: `inquiry:${String(currentInquiry._id)}:offer:${String(bookingId)}`,
        session,
      });
    } else {
      await notify({
        userId: String(currentInquiry.clientId),
        type: "message",
        title: notificationTitle,
        body: input.kind === "decline"
          ? INQUIRY_DECLINE_REASONS[input.declineReason]
          : currentInquiry.eventTitle,
        link: `/messages/${String(currentConversation._id)}`,
        dedupeKey: `inquiry:${String(currentInquiry._id)}:message:${String(posted._id)}`,
        session,
      });
    }
    return {
      kind: input.kind,
      conversationId: String(currentConversation._id),
      ...(bookingId ? { bookingId } : {}),
    };
  });
}

export async function expireInquiries(now = new Date()): Promise<number> {
  const due = await InquiryModel.find({ status: "open", expiresAt: trusted({ $lte: now }) })
    .sort({ expiresAt: 1, _id: 1 })
    .limit(500)
    .select("_id clientId eventTitle")
    .lean()
    .exec();
  let expiredCount = 0;
  for (const inquiry of due) {
    const changed = await inTransaction(async (session) => {
      const result = await InquiryModel.updateOne(
        { _id: inquiry._id, status: "open", expiresAt: trusted({ $lte: now }) },
        { $set: { status: "expired" } },
        { session },
      ).exec();
      if (!result.modifiedCount) return false;
      const conversation = await ConversationModel.findOne({
        "context.type": "inquiry",
        "context.refId": inquiry._id,
      }).select("_id").session(session).lean().exec();
      await notify({
        userId: String(inquiry.clientId),
        type: "message",
        title: "Your inquiry expired",
        body: `${inquiry.eventTitle} · the artist did not respond within 7 days.`,
        link: conversation ? `/messages/${String(conversation._id)}` : "",
        dedupeKey: `inquiry:${String(inquiry._id)}:expired`,
        session,
      });
      return true;
    });
    if (changed) expiredCount += 1;
  }
  return expiredCount;
}

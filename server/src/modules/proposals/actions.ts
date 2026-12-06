import { trusted } from "../../lib/db";
import { assertNotBlocked } from "../safety/blocks";
import { startSession, Types, type ClientSession } from "mongoose";
import {
  isDateBookable,
  type AvailabilityRules,
} from "../../../../src/domain/availability";
import { computeBookingFees } from "../../../../src/domain/fees";
import { maskPreBookingMessage } from "../../../../src/domain/masking";
import { MAX_PROPOSAL_ROUNDS } from "../../../../src/domain/proposals";
import { formatPaise, MAX_AGREED_PAISE } from "../../../../src/domain/money";
import { AWAITING_PAYMENT_HOURS } from "../../../../src/domain/timers";
import type { AuthenticatedUser, MarketplaceRole } from "../../middleware/auth";
import { DomainError } from "../../lib/errors";
import {
  ArtistProfileModel,
  AvailabilityRuleModel,
  BlockedDateModel,
  BookingModel,
  ConversationModel,
  MessageModel,
  OfferModel,
} from "../../models/Marketplace";
import { notify } from "../notifications";
import { respondToInquiry } from "../inquiries/actions";

const LIVE_BOOKING_STATUSES = ["awaiting_payment", "confirmed", "in_progress", "completion_pending"] as const;
const DEFAULT_WEEKLY = Array.from({ length: 7 }, (_, day) => ({ day, available: day >= 1 && day <= 5 }));
const VALIDITY_HOURS = [24, 48, 72] as const;

export interface SendOfferInput {
  conversationId: string;
  amountPaise: number;
  message: string;
  validityHours: typeof VALIDITY_HOURS[number];
}

interface OfferActionInput {
  offerId: string;
  version: number;
}

async function inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}

function validateSendOffer(input: SendOfferInput): string {
  if (!Number.isInteger(input.amountPaise) || input.amountPaise < 100 || input.amountPaise > MAX_AGREED_PAISE) {
    throw new DomainError("invalid_input", "Enter an offer from ₹1 to ₹1 crore in whole paise.");
  }
  if (!VALIDITY_HOURS.includes(input.validityHours)) {
    throw new DomainError("invalid_input", "Choose an offer validity of 24, 48, or 72 hours.");
  }
  if (typeof input.message !== "string" || input.message.length > 2_000) {
    throw new DomainError("invalid_input", "Keep the offer note under 2,000 characters.");
  }
  return maskPreBookingMessage(input.message.trim()).body;
}

function roleForBooking(user: AuthenticatedUser, booking: {
  artistId: Types.ObjectId;
  clientId: Types.ObjectId;
}): MarketplaceRole {
  const userId = new Types.ObjectId(user.id);
  if (booking.artistId.equals(userId)) return "artist";
  if (booking.clientId.equals(userId)) return "client";
  throw new DomainError("forbidden", "You aren't a participant in this booking.");
}

function assertOfferActor(user: AuthenticatedUser, booking: {
  artistId: Types.ObjectId;
  clientId: Types.ObjectId;
}): MarketplaceRole {
  const role = roleForBooking(user, booking);
  if (!user.roles.includes(role)) throw new DomainError("forbidden", "Your account doesn't have access to this booking.");
  return role;
}

async function sendOfferForBooking(
  user: AuthenticatedUser,
  bookingId: Types.ObjectId,
  conversationId: Types.ObjectId,
  input: SendOfferInput,
  message: string,
  now: Date,
): Promise<{ offerId: string; version: number }> {
  return inTransaction(async (session) => {
    const userId = new Types.ObjectId(user.id);
    const booking = await BookingModel.findById(bookingId).session(session).exec();
    const conversation = await ConversationModel.findOne({
      _id: conversationId,
      participants: userId,
      "context.refId": bookingId,
    }).session(session).exec();
    if (!booking || !conversation) throw new DomainError("not_found", "This booking conversation isn't available.");
    const role = assertOfferActor(user, booking);
    await assertNotBlocked(user.id, role === "artist" ? booking.clientId : booking.artistId, session);
    if (!["proposal_received", "negotiating"].includes(booking.status)) {
      throw new DomainError("already_accepted", "This booking's offer stage is closed.");
    }

    const latest = await OfferModel.findOne({ bookingId }).sort({ version: -1 }).session(session).exec();
    if (latest?.version && latest.version >= MAX_PROPOSAL_ROUNDS) {
      throw new DomainError("invalid_transition", `Offers are limited to ${MAX_PROPOSAL_ROUNDS} versions. Accept or decline the latest offer.`);
    }
    let pending = await OfferModel.findOne({ bookingId, status: "pending" }).session(session).exec();
    if (pending && pending.expiresAt.valueOf() <= now.valueOf()) {
      pending.status = "expired";
      await pending.save({ session });
      pending = null;
    }
    if (pending?.fromRole === role) {
      throw new DomainError("conflict", "Your offer is still awaiting a response. Withdraw it before sending another version.");
    }

    if (pending) {
      pending.status = "superseded";
      await pending.save({ session });
    }

    const version = (latest?.version ?? 0) + 1;
    booking.status = "negotiating";
    booking.version += 1;
    await booking.save({ session });

    const [offer] = await OfferModel.create([{
      bookingId,
      bookingVersion: booking.version,
      version,
      fromRole: role,
      amountPaise: input.amountPaise,
      message,
      status: "pending",
      expiresAt: new Date(now.valueOf() + input.validityHours * 60 * 60 * 1_000),
    }], { session });

    const recipientId = role === "artist" ? booking.clientId : booking.artistId;
    const body = `${role === "artist" ? "Artist" : "Client"} sent offer v${version} for ${formatPaise(input.amountPaise)}.`;
    const [systemMessage] = await MessageModel.create([{
      conversationId,
      kind: "system",
      system: true,
      body,
    }], { session });
    conversation.lastMessageAt = systemMessage!.createdAt;
    conversation.lastMessagePreview = body.slice(0, 240);
    conversation.unread.set(String(recipientId), Number(conversation.unread.get(String(recipientId)) ?? 0) + 1);
    await conversation.save({ session });

    await notify({
      userId: String(recipientId),
      type: pending ? "offer_countered" : "offer_received",
      title: pending ? "You received a counter-offer" : "You received an offer",
      body: `${formatPaise(input.amountPaise)} · ${booking.eventDate}`,
      link: `/messages/${String(conversationId)}`,
      dedupeKey: `offer:${String(offer!._id)}:received`,
      session,
    });

    return { offerId: String(offer!._id), version };
  });
}

export async function sendOffer(user: AuthenticatedUser, input: SendOfferInput): Promise<{ offerId: string; version: number }> {
  const message = validateSendOffer(input);
  const userId = new Types.ObjectId(user.id);
  const conversation = await ConversationModel.findOne({
    _id: new Types.ObjectId(input.conversationId),
    participants: userId,
  }).select("_id context").lean().exec();
  if (!conversation) throw new DomainError("not_found", "This conversation isn't available.");

  if (conversation.context.type === "inquiry") {
    if (!user.roles.includes("artist")) throw new DomainError("forbidden", "Only the artist can send the first offer.");
    const result = await respondToInquiry(user, {
      inquiryId: String(conversation.context.refId),
      kind: "send_offer",
      amountPaise: input.amountPaise,
      message: input.message.trim() || `Offer of ${formatPaise(input.amountPaise)} for your event.`,
      validityHours: input.validityHours,
    });
    if (!result.bookingId) throw new DomainError("internal_error", "The offer was sent without a booking reference.");
    const offer = await OfferModel.findOne({ bookingId: new Types.ObjectId(result.bookingId) })
      .sort({ version: -1 })
      .select("_id version")
      .lean()
      .exec();
    if (!offer) throw new DomainError("internal_error", "The offer was sent but could not be loaded.");
    return { offerId: String(offer._id), version: offer.version };
  }

  if (conversation.context.type !== "booking") {
    throw new DomainError("invalid_transition", "Offers can only be sent in a booking conversation.");
  }

  return sendOfferForBooking(
    user,
    conversation.context.refId,
    new Types.ObjectId(input.conversationId),
    input,
    message,
    new Date(),
  );
}

async function checkDateBookable(
  booking: { _id: Types.ObjectId; artistId: Types.ObjectId; eventDate: string },
  now: Date,
  session: ClientSession,
): Promise<Types.ObjectId> {
  const profile = await ArtistProfileModel.findOne({ userId: booking.artistId })
    .select("_id")
    .session(session)
    .lean()
    .exec();
  if (!profile) throw new DomainError("not_found", "The artist profile for this booking could not be found.");
  // Serialize competing accepts for this artist before checking capacity.
  await AvailabilityRuleModel.updateOne(
    { artistId: profile._id },
    { $inc: { reservationRevision: 1 } },
    { upsert: true, setDefaultsOnInsert: true, session },
  ).exec();
  const ruleRecord = await AvailabilityRuleModel.findOne({ artistId: profile._id })
    .select("weekly leadTimeDays maxBookingsPerDay")
    .session(session)
    .lean()
    .exec();
  const blockedDates = await BlockedDateModel.find({ artistId: profile._id, date: booking.eventDate })
    .select("date reason")
    .session(session)
    .lean()
    .exec();
  const otherBookings = await BookingModel.countDocuments({
    artistId: booking.artistId,
    eventDate: booking.eventDate,
    status: trusted({ $in: LIVE_BOOKING_STATUSES }),
    _id: trusted({ $ne: booking._id }),
  }).session(session).exec();

  const rules: AvailabilityRules & { maxBookingsPerDay: number } = {
    weekly: ruleRecord?.weekly?.length ? ruleRecord.weekly : DEFAULT_WEEKLY,
    leadTimeDays: ruleRecord?.leadTimeDays ?? 0,
    maxBookingsPerDay: ruleRecord?.maxBookingsPerDay ?? 1,
  };
  const result = isDateBookable({
    date: booking.eventDate,
    now,
    rules,
    blockedDates,
    confirmedBookingsOnDate: otherBookings,
  });
  if (!result.ok) {
    const messages = {
      past: "The event date has passed.",
      lead_time: "The event date is now inside the artist's lead-time window.",
      weekday_off: "The artist is no longer available on that weekday.",
      blocked: "The artist has blocked this event date.",
      fully_booked: "The artist is fully booked on this date.",
    } as const;
    throw new DomainError("conflict", messages[result.reason]);
  }
  return profile._id;
}

export async function acceptOffer(user: AuthenticatedUser, input: OfferActionInput, now = new Date()): Promise<string> {
  if (!Number.isInteger(input.version) || input.version < 1) {
    throw new DomainError("invalid_input", "Choose a valid offer version.");
  }
  let expired = false;
  let bookingId: string | undefined;

  await inTransaction(async (session) => {
    const offer = await OfferModel.findById(new Types.ObjectId(input.offerId)).session(session).exec();
    if (!offer) throw new DomainError("not_found", "This offer no longer exists.");
    const booking = await BookingModel.findById(offer.bookingId).session(session).exec();
    if (!booking) throw new DomainError("not_found", "The booking for this offer no longer exists.");
    const role = assertOfferActor(user, booking);
    await assertNotBlocked(user.id, role === "artist" ? booking.clientId : booking.artistId, session);
    if (!["proposal_received", "negotiating"].includes(booking.status)) {
      throw new DomainError("already_accepted", "This booking's offer stage is closed.");
    }

    if (offer.version !== input.version) throw new DomainError("stale_proposal", "This offer version has changed. Review the latest offer.");
    if (offer.fromRole === role) throw new DomainError("own_proposal", "You can't accept your own offer.");
    if (offer.status === "expired") throw new DomainError("expired", "This offer has expired.");
    if (offer.status !== "pending") throw new DomainError("stale_proposal", "This offer is no longer pending.");
    const latest = await OfferModel.findOne({ bookingId: booking._id }).sort({ version: -1 }).session(session).exec();
    if (!latest || !latest._id.equals(offer._id)) throw new DomainError("stale_proposal", "A newer offer exists. Review it before responding.");
    if (booking.version !== offer.bookingVersion) throw new DomainError("stale_proposal", "The booking changed. Review the latest offer before responding.");
    if (offer.expiresAt.valueOf() <= now.valueOf()) {
      offer.status = "expired";
      await offer.save({ session });
      expired = true;
      return;
    }

    const artistProfileId = await checkDateBookable(booking, now, session);

    const conversation = await ConversationModel.findOne({
      participants: trusted({ $all: [booking.artistId, booking.clientId] }),
      "context.refId": booking._id,
    }).session(session).exec();
    if (!conversation) throw new DomainError("not_found", "The booking conversation could not be found.");

    const fees = computeBookingFees(offer.amountPaise);
    offer.status = "accepted";
    await offer.save({ session });
    await OfferModel.updateMany(
      { bookingId: booking._id, _id: trusted({ $ne: offer._id }), status: "pending" },
      { $set: { status: "superseded" } },
      { session },
    ).exec();

    booking.status = "offer_accepted";
    booking.statusHistory.push({
      status: "offer_accepted",
      actorId: new Types.ObjectId(user.id),
      actorRole: role,
      note: `Accepted offer v${offer.version} (${formatPaise(offer.amountPaise)}).`,
      at: now,
    });
    booking.agreedPaise = offer.amountPaise;
    booking.feeSnapshot = fees;
    await booking.save({ session });
    booking.status = "awaiting_payment";
    booking.statusHistory.push({
      status: "awaiting_payment",
      actorId: null,
      actorRole: "system",
      note: `Payment is due within ${AWAITING_PAYMENT_HOURS} hours.`,
      at: now,
    });
    booking.awaitingPaymentUntil = new Date(now.valueOf() + AWAITING_PAYMENT_HOURS * 60 * 60 * 1_000);
    booking.version += 1;
    await booking.save({ session });

    await BlockedDateModel.create([{
      artistId: artistProfileId,
      date: booking.eventDate,
      reason: "hold",
      bookingId: booking._id,
      note: "Awaiting payment",
    }], { session });

    const recipientId = role === "artist" ? booking.clientId : booking.artistId;
    const body = `Offer v${offer.version} was accepted for ${formatPaise(offer.amountPaise)}. Payment is due within ${AWAITING_PAYMENT_HOURS} hours.`;
    const [systemMessage] = await MessageModel.create([{
      conversationId: conversation._id,
      kind: "system",
      system: true,
      body,
    }], { session });
    conversation.lastMessageAt = systemMessage!.createdAt;
    conversation.lastMessagePreview = body.slice(0, 240);
    conversation.unread.set(String(recipientId), Number(conversation.unread.get(String(recipientId)) ?? 0) + 1);
    await conversation.save({ session });

    for (const recipient of [booking.artistId, booking.clientId]) {
      await notify({
        userId: String(recipient),
        type: "offer_accepted",
        title: "Offer accepted",
        body: `${booking.eventDate} · ${formatPaise(offer.amountPaise)}`,
        link: `/bookings/${String(booking._id)}`,
        dedupeKey: `booking:${String(booking._id)}:offer-accepted`,
        session,
      });
    }
    bookingId = String(booking._id);
  });

  if (expired) throw new DomainError("expired", "This offer has expired. Ask for a renewed offer.");
  if (!bookingId) throw new DomainError("internal_error", "The offer could not be accepted.");
  return bookingId;
}

async function loadCurrentOffer(
  user: AuthenticatedUser,
  input: OfferActionInput,
  session: ClientSession,
) {
  if (!Number.isInteger(input.version) || input.version < 1) {
    throw new DomainError("invalid_input", "Choose a valid offer version.");
  }
  const offer = await OfferModel.findById(new Types.ObjectId(input.offerId)).session(session).exec();
  if (!offer) throw new DomainError("not_found", "This offer no longer exists.");
  const booking = await BookingModel.findById(offer.bookingId).session(session).exec();
  if (!booking) throw new DomainError("not_found", "The booking for this offer no longer exists.");
  const role = assertOfferActor(user, booking);
  await assertNotBlocked(user.id, role === "artist" ? booking.clientId : booking.artistId, session);
  if (!["proposal_received", "negotiating"].includes(booking.status)) {
    throw new DomainError("already_accepted", "This booking's offer stage is closed.");
  }
  if (offer.version !== input.version) throw new DomainError("stale_proposal", "This offer version has changed.");
  if (offer.status === "expired") throw new DomainError("expired", "This offer has expired.");
  if (offer.status !== "pending") throw new DomainError("stale_proposal", "This offer is no longer pending.");
  const latest = await OfferModel.findOne({ bookingId: booking._id }).sort({ version: -1 }).session(session).exec();
  if (!latest || !latest._id.equals(offer._id)) throw new DomainError("stale_proposal", "A newer offer exists.");
  if (offer.fromRole === role) throw new DomainError("own_proposal", "You can't respond to your own offer.");
  const conversation = await ConversationModel.findOne({
    participants: trusted({ $all: [booking.artistId, booking.clientId] }),
    "context.refId": booking._id,
  }).session(session).exec();
  if (!conversation) throw new DomainError("not_found", "The booking conversation could not be found.");
  return { offer, booking, role, conversation };
}

export async function declineOffer(
  user: AuthenticatedUser,
  input: OfferActionInput & { reason?: string },
): Promise<{ declined: true }> {
  const now = new Date();
  let expired = false;
  await inTransaction(async (session) => {
    const { offer, booking, role, conversation } = await loadCurrentOffer(user, input, session);
    if (offer.expiresAt.valueOf() <= now.valueOf()) {
      offer.status = "expired";
      await offer.save({ session });
      expired = true;
      return;
    }
    offer.status = "declined";
    await offer.save({ session });
    booking.status = "negotiating";
    booking.version += 1;
    await booking.save({ session });
    const recipientId = role === "artist" ? booking.clientId : booking.artistId;
    // A reason is free text between two people who haven't booked yet: contact details stay masked.
    const reason = input.reason?.trim() ? maskPreBookingMessage(input.reason.trim()).body : "";
    const body = `Offer v${offer.version} was declined.${reason ? ` ${reason}` : ""}`;
    const [message] = await MessageModel.create([{
      conversationId: conversation._id,
      kind: "system",
      system: true,
      body: body.slice(0, 2_000),
    }], { session });
    conversation.lastMessageAt = message!.createdAt;
    conversation.lastMessagePreview = body.slice(0, 240);
    conversation.unread.set(String(recipientId), Number(conversation.unread.get(String(recipientId)) ?? 0) + 1);
    await conversation.save({ session });
  });
  if (expired) throw new DomainError("expired", "This offer has expired.");
  return { declined: true };
}

export async function withdrawOffer(user: AuthenticatedUser, offerId: string): Promise<{ withdrawn: true }> {
  const now = new Date();
  let expired = false;
  await inTransaction(async (session) => {
    const offer = await OfferModel.findById(new Types.ObjectId(offerId)).session(session).exec();
    if (!offer) throw new DomainError("not_found", "This offer no longer exists.");
    const booking = await BookingModel.findById(offer.bookingId).session(session).exec();
    if (!booking) throw new DomainError("not_found", "The booking for this offer no longer exists.");
    const role = assertOfferActor(user, booking);
    await assertNotBlocked(user.id, role === "artist" ? booking.clientId : booking.artistId, session);
    if (!["proposal_received", "negotiating"].includes(booking.status)) {
      throw new DomainError("already_accepted", "This booking's offer stage is closed.");
    }
    if (offer.fromRole !== role) throw new DomainError("forbidden", "Only the person who sent this offer can withdraw it.");
    if (offer.status === "expired") throw new DomainError("expired", "This offer has expired.");
    if (offer.status !== "pending") throw new DomainError("invalid_transition", "Only a pending offer can be withdrawn.");
    if (offer.expiresAt.valueOf() <= now.valueOf()) {
      offer.status = "expired";
      await offer.save({ session });
      expired = true;
      return;
    }
    if (offer.version >= MAX_PROPOSAL_ROUNDS) {
      throw new DomainError("invalid_transition", "The final offer can't be withdrawn. Accept or decline it.");
    }
    const latest = await OfferModel.findOne({ bookingId: booking._id }).sort({ version: -1 }).session(session).exec();
    if (!latest || !latest._id.equals(offer._id)) throw new DomainError("stale_proposal", "A newer offer exists.");
    const conversation = await ConversationModel.findOne({
      participants: trusted({ $all: [booking.artistId, booking.clientId] }),
      "context.refId": booking._id,
    }).session(session).exec();
    if (!conversation) throw new DomainError("not_found", "The booking conversation could not be found.");

    offer.status = "withdrawn";
    await offer.save({ session });
    booking.status = "negotiating";
    booking.version += 1;
    await booking.save({ session });
    const recipientId = role === "artist" ? booking.clientId : booking.artistId;
    const body = `Offer v${offer.version} was withdrawn.`;
    const [message] = await MessageModel.create([{
      conversationId: conversation._id,
      kind: "system",
      system: true,
      body,
    }], { session });
    conversation.lastMessageAt = message!.createdAt;
    conversation.lastMessagePreview = body;
    conversation.unread.set(String(recipientId), Number(conversation.unread.get(String(recipientId)) ?? 0) + 1);
    await conversation.save({ session });
  });
  if (expired) throw new DomainError("expired", "This offer has expired.");
  return { withdrawn: true };
}

/** Scheduled job: offers nobody answered in time. Safe to run repeatedly. */
export async function expirePendingOffers(now = new Date()): Promise<number> {
  const result = await OfferModel.updateMany(
    { status: "pending", expiresAt: trusted({ $lte: now }) },
    { $set: { status: "expired" } },
  ).exec();
  return result.modifiedCount;
}

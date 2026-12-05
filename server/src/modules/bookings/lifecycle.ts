import { trusted } from "../../lib/db";
import { startSession, Types, type ClientSession, type HydratedDocument } from "mongoose";
import { assertTransition } from "../../../../src/domain/bookings";
import { maskMessage } from "../../../../src/domain/masking";
import { AUTO_COMPLETE_HOURS } from "../../../../src/domain/timers";
import type { BookingLifecycleStatus, MarketplaceRole } from "../../../../src/types/marketplace";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  ArtistProfileModel,
  BlockedDateModel,
  BookingModel,
  ConversationModel,
  MessageModel,
} from "../../models/Marketplace";

/** Shared steps for every booking status change, whether a person or a scheduled job makes it. */

// The schemas are registered through `models.X ?? model(...)`, so mongoose can't infer document types.
export type BookingDoc = HydratedDocument<any>; // any: see above

export async function inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}

export function participantRole(user: AuthenticatedUser, booking: BookingDoc): MarketplaceRole {
  if (String(booking.clientId) === user.id) return "client";
  if (String(booking.artistId) === user.id) return "artist";
  throw new DomainError("forbidden", "You aren't a participant in this booking.");
}

export async function loadParticipantBooking(
  user: AuthenticatedUser,
  bookingId: string,
  session: ClientSession,
): Promise<{ booking: BookingDoc; role: MarketplaceRole }> {
  const booking = await BookingModel.findById(new Types.ObjectId(bookingId)).session(session).exec();
  if (!booking) throw new DomainError("not_found", "Booking not found.");
  return { booking, role: participantRole(user, booking) };
}

/** Check the state machine, then record the change and its side fields on the document. */
export function applyTransition(
  booking: BookingDoc,
  to: BookingLifecycleStatus,
  change: {
    actor: MarketplaceRole | "system" | "admin";
    actorId: string | null;
    now: Date;
    /** Shown to both participants, so mask contact details before passing it in. */
    reason?: string;
  },
): void {
  const reason = change.reason?.trim() ?? "";
  assertTransition(booking as { status: BookingLifecycleStatus }, to, change.actor, reason);
  booking.status = to;
  booking.version += 1;
  booking.statusHistory.push({
    status: to,
    actorId: change.actorId ? new Types.ObjectId(change.actorId) : null,
    actorRole: change.actor,
    note: reason.slice(0, 600),
    at: change.now,
  });
  if (to === "completion_pending") {
    booking.completionDueAt = new Date(change.now.valueOf() + AUTO_COMPLETE_HOURS * 60 * 60 * 1_000);
  }
  if (to === "completed") booking.completedAt = change.now;
  if (to === "cancelled") {
    booking.cancelledBy = change.actor === "admin" ? "system" : change.actor;
    booking.cancelReason = reason.slice(0, 600);
  }
}

function conversationRefs(booking: BookingDoc): Types.ObjectId[] {
  return [booking._id, booking.gigId, booking.applicationId, booking.inquiryId]
    .filter((id): id is Types.ObjectId => Boolean(id));
}

/** A pair can have a thread per subject; these are the ones that belong to this booking. */
export function bookingConversationFilter(booking: BookingDoc) {
  return {
    participants: trusted({ $all: [booking.artistId, booking.clientId] }),
    "context.refId": trusted({ $in: conversationRefs(booking) }),
  };
}

/** Reasons are shown to the other side, so the pre-confirmation contact rule applies to them too. */
export async function maskForParticipants(booking: BookingDoc, text: string, session: ClientSession): Promise<string> {
  const unlocked = await ConversationModel.exists({
    ...bookingConversationFilter(booking),
    contactsUnlocked: true,
  }).session(session);
  return text.trim() ? maskMessage(text, { contactsUnlocked: Boolean(unlocked) }).masked : "";
}

export async function postBookingMessage(
  booking: BookingDoc,
  body: string,
  unreadFor: readonly Types.ObjectId[],
  session: ClientSession,
): Promise<void> {
  let conversation = await ConversationModel.findOne(bookingConversationFilter(booking)).session(session).exec();
  if (!conversation) {
    [conversation] = await ConversationModel.create([{
      participants: [booking.artistId, booking.clientId],
      context: { type: "booking", refId: booking._id },
    }], { session });
  }
  const [message] = await MessageModel.create([{
    conversationId: conversation!._id,
    kind: "system",
    system: true,
    body: body.slice(0, 2_000),
  }], { session });
  conversation!.lastMessageAt = message!.createdAt;
  conversation!.lastMessagePreview = body.slice(0, 240);
  for (const userId of unreadFor) {
    const count = Number(conversation!.unread.get(String(userId)) ?? 0);
    conversation!.unread.set(String(userId), count + 1);
  }
  await conversation!.save({ session });
}

/** A cancelled booking gives the date back to the artist. */
export async function releaseDateHold(booking: BookingDoc, session: ClientSession): Promise<void> {
  await BlockedDateModel.deleteMany({ bookingId: booking._id }, { session }).exec();
}

export async function recordCompletion(booking: BookingDoc, session: ClientSession): Promise<void> {
  await ArtistProfileModel.updateOne(
    { userId: booking.artistId },
    { $inc: { completedBookings: 1 } },
    { session },
  ).exec();
}

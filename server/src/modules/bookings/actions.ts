import { startSession, Types } from "mongoose";
import { assertTransition, BOOKING_STATUS_LABELS } from "../../../../src/domain/bookings";
import type { BookingLifecycleStatus, MarketplaceRole } from "../../../../src/types/marketplace";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import { BookingModel, ConversationModel, MessageModel } from "../../models/Marketplace";
import { notify } from "../notifications";

export async function transitionBooking(
  user: AuthenticatedUser,
  bookingId: string,
  to: BookingLifecycleStatus,
  reason?: string,
): Promise<{ status: BookingLifecycleStatus }> {
  const session = await startSession();
  try {
    let result: { status: BookingLifecycleStatus } | undefined;
    await session.withTransaction(async () => {
      const booking = await BookingModel.findById(new Types.ObjectId(bookingId)).session(session).exec();
      if (!booking) throw new DomainError("not_found", "Booking not found.");

      const userId = new Types.ObjectId(user.id);
      let actor: MarketplaceRole;
      let recipientId: Types.ObjectId;
      if (booking.clientId.equals(userId)) {
        actor = "client";
        recipientId = booking.artistId;
      } else if (booking.artistId.equals(userId)) {
        actor = "artist";
        recipientId = booking.clientId;
      } else {
        throw new DomainError("forbidden", "You aren't a participant in this booking.");
      }

      assertTransition(booking, to, actor, reason);
      booking.status = to;
      booking.version += 1;
      if (to === "cancelled") {
        booking.cancelledBy = actor;
        booking.cancelReason = reason?.trim() ?? "";
      }
      await booking.save({ session });

      const refs = [booking._id, booking.gigId, booking.applicationId, booking.inquiryId]
        .filter((id): id is Types.ObjectId => Boolean(id));
      let conversation = await ConversationModel.findOne({
        participants: { $all: [booking.artistId, booking.clientId] },
        "context.refId": { $in: refs },
      }).session(session).exec();
      if (!conversation) {
        [conversation] = await ConversationModel.create([{
          participants: [booking.artistId, booking.clientId],
          context: { type: "booking", refId: booking._id },
        }], { session });
      }

      const body = to === "cancelled"
        ? `Booking cancelled by the ${actor}. Reason: ${reason?.trim() ?? ""}`
        : `Booking status changed to ${BOOKING_STATUS_LABELS[to].toLowerCase()}.`;
      const [message] = await MessageModel.create([{
        conversationId: conversation!._id,
        kind: "system",
        system: true,
        body,
      }], { session });
      conversation!.lastMessageAt = message!.createdAt;
      conversation!.lastMessagePreview = body.slice(0, 240);
      conversation!.unread.set(String(recipientId), Number(conversation!.unread.get(String(recipientId)) ?? 0) + 1);
      await conversation!.save({ session });
      await notify({
        userId: String(recipientId),
        type: to === "confirmed" ? "booking_confirmed" : "booking",
        title: `Booking ${BOOKING_STATUS_LABELS[to].toLowerCase()}`,
        body: body.slice(0, 240),
        link: `/bookings/${bookingId}`,
        session,
      });
      result = { status: to };
    });
    if (!result) throw new DomainError("internal_error", "Booking status could not be updated.");
    return result;
  } finally {
    await session.endSession();
  }
}

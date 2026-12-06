import { Types } from "mongoose";
import {
  assertCanMarkCompleted,
  assertCanMarkStarted,
  assertTransition,
  BOOKING_STATUS_LABELS,
  canTransition,
  isOfferStage,
} from "../../../../src/domain/bookings";
import { AUTO_COMPLETE_HOURS } from "../../../../src/domain/timers";
import type { BookingLifecycleStatus } from "../../../../src/types/marketplace";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import { ReportModel } from "../../models/Marketplace";
import { notify } from "../notifications";
import type { RazorpayGateway } from "../payments/gateway";
import { cancelBooking } from "./cancel";
import {
  applyTransition,
  inTransaction,
  loadParticipantBooking,
  maskForParticipants,
  postBookingMessage,
  recordCompletion,
} from "./lifecycle";

type StatusResult = { status: BookingLifecycleStatus };

export async function markEventStarted(
  user: AuthenticatedUser,
  bookingId: string,
  now = new Date(),
): Promise<StatusResult> {
  return inTransaction(async (session) => {
    const { booking, role } = await loadParticipantBooking(user, bookingId, session);
    if (role !== "artist") throw new DomainError("forbidden", "Only the artist can mark the event started.");
    // The scheduled job may have got there first, or the button was pressed twice.
    if (booking.status === "in_progress") return { status: "in_progress" as const };
    assertTransition(booking as { status: BookingLifecycleStatus }, "in_progress", "artist");
    assertCanMarkStarted(booking as { eventDate: string }, now);

    applyTransition(booking, "in_progress", { actor: "artist", actorId: user.id, now });
    await booking.save({ session });
    const body = "The artist marked the event as started.";
    await postBookingMessage(booking, body, [booking.clientId], session);
    await notify({
      userId: String(booking.clientId),
      type: "booking",
      title: "Your event has started",
      body,
      link: `/bookings/${bookingId}`,
      dedupeKey: `booking:${bookingId}:started`,
      session,
    });
    return { status: "in_progress" as const };
  });
}

export async function markEventCompleted(
  user: AuthenticatedUser,
  bookingId: string,
  now = new Date(),
): Promise<StatusResult> {
  return inTransaction(async (session) => {
    const { booking, role } = await loadParticipantBooking(user, bookingId, session);
    if (role !== "artist") throw new DomainError("forbidden", "Only the artist can mark the event completed.");
    if (booking.status === "completion_pending") return { status: "completion_pending" as const };
    // `confirmed` is accepted too: the job that starts events may not have run yet.
    if (booking.status !== "confirmed") {
      assertTransition(booking as { status: BookingLifecycleStatus }, "completion_pending", "artist");
    }
    assertCanMarkCompleted(booking as { eventStartsAt: Date }, now);

    if (booking.status === "confirmed") {
      applyTransition(booking, "in_progress", { actor: "artist", actorId: user.id, now });
    }
    applyTransition(booking, "completion_pending", { actor: "artist", actorId: user.id, now });
    await booking.save({ session });
    const body = `The artist marked the event as completed. Confirm or report a problem within ${AUTO_COMPLETE_HOURS} hours, after which it completes automatically.`;
    await postBookingMessage(booking, body, [booking.clientId], session);
    await notify({
      userId: String(booking.clientId),
      type: "completion_requested",
      title: "Confirm your event is complete",
      body,
      link: `/bookings/${bookingId}`,
      dedupeKey: `booking:${bookingId}:completion-requested`,
      session,
    });
    return { status: "completion_pending" as const };
  });
}

export async function confirmCompletion(
  user: AuthenticatedUser,
  bookingId: string,
  now = new Date(),
): Promise<StatusResult> {
  return transitionBooking(user, bookingId, "completed", undefined, now);
}

/**
 * Always records a report for support. While work is under way it also raises a dispute, which
 * stops auto-completion. The other participant is told only in that case.
 */
export async function reportProblem(
  user: AuthenticatedUser,
  bookingId: string,
  reason: string,
  now = new Date(),
): Promise<StatusResult & { disputed: boolean }> {
  const details = reason.trim();
  if (details.length < 5 || details.length > 500) {
    throw new DomainError("invalid_input", "Describe the problem in 5 to 500 characters.");
  }
  return inTransaction(async (session) => {
    const { booking, role } = await loadParticipantBooking(user, bookingId, session);
    const status = booking.status as BookingLifecycleStatus;
    if (isOfferStage(status)) {
      throw new DomainError("invalid_transition", "Nothing is booked yet. Use the report option in your conversation.");
    }
    const reporterId = new Types.ObjectId(user.id);
    const filter = { reporterId, targetType: "booking", targetId: booking._id, status: "open" };
    await ReportModel.updateOne(
      filter,
      { $setOnInsert: { ...filter, reason: "booking_problem", details } },
      { upsert: true, session },
    ).exec();

    // A finished booking is disputed through the dispute form, which checks the 7 day window.
    if (status === "completed" || !canTransition({ status }, "disputed", role)) {
      return { status, disputed: status === "disputed" };
    }
    const shared = await maskForParticipants(booking, details, session);
    applyTransition(booking, "disputed", { actor: role, actorId: user.id, now, reason: shared });
    await booking.save({ session });
    const otherId = role === "artist" ? booking.clientId : booking.artistId;
    const body = `The ${role} reported a problem: ${shared}`;
    await postBookingMessage(booking, body, [otherId], session);
    await notify({
      userId: String(otherId),
      type: "dispute_opened",
      title: "A problem was reported on your booking",
      body: body.slice(0, 240),
      link: `/bookings/${bookingId}`,
      dedupeKey: `booking:${bookingId}:disputed`,
      session,
    });
    return { status: "disputed" as const, disputed: true };
  });
}

/**
 * General transition entry point. Event-day moves and disputes are routed to their own actions so
 * this can't be used to skip their date checks or the support report.
 */
export async function transitionBooking(
  user: AuthenticatedUser,
  bookingId: string,
  to: BookingLifecycleStatus,
  reason?: string,
  now = new Date(),
  gateway: RazorpayGateway | null = null,
): Promise<StatusResult> {
  // Every cancellation goes through the refund and strike rules.
  if (to === "cancelled") {
    const { status } = await cancelBooking(user, bookingId, reason ?? "", { gateway, now });
    return { status };
  }
  if (to === "in_progress") return markEventStarted(user, bookingId, now);
  if (to === "completion_pending") return markEventCompleted(user, bookingId, now);
  if (to === "disputed") {
    await inTransaction(async (session) => {
      const { booking, role } = await loadParticipantBooking(user, bookingId, session);
      assertTransition(booking as { status: BookingLifecycleStatus }, to, role, reason);
    });
    const result = await reportProblem(user, bookingId, reason ?? "", now);
    return { status: result.status };
  }

  return inTransaction(async (session) => {
    const { booking, role } = await loadParticipantBooking(user, bookingId, session);
    const shared = await maskForParticipants(booking, reason ?? "", session);
    applyTransition(booking, to, { actor: role, actorId: user.id, now, reason: shared });
    await booking.save({ session });
    if (to === "completed") await recordCompletion(booking, session);

    const recipientId = role === "artist" ? booking.clientId : booking.artistId;
    const body = `Booking status changed to ${BOOKING_STATUS_LABELS[to].toLowerCase()}.`;
    await postBookingMessage(booking, body, [recipientId], session);
    await notify({
      userId: String(recipientId),
      type: "booking",
      title: `Booking ${BOOKING_STATUS_LABELS[to].toLowerCase()}`,
      body: body.slice(0, 240),
      link: `/bookings/${bookingId}`,
      session,
    });
    return { status: to };
  });
}

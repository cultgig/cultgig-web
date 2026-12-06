import { trusted } from "../../lib/db";
import { Types, type ClientSession } from "mongoose";
import {
  ARTIST_STRIKE_LIMIT,
  ARTIST_STRIKE_WINDOW_DAYS,
  assertCanCancel,
  computeRefund,
} from "../../../../src/domain/cancellation";
import type { BookingFees } from "../../../../src/domain/fees";
import { formatPaise } from "../../../../src/domain/money";
import type { CancellationResult } from "../../../../src/services/backend/types";
import type { MarketplaceRole } from "../../../../src/types/marketplace";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import { ArtistProfileModel, BookingModel, RefundModel, ReportModel } from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { notify } from "../notifications";
import { alertAdmins } from "../payments/alerts";
import type { RazorpayGateway } from "../payments/gateway";
import { heldPayment, queuePlannedRefund, submitRefund } from "../payments/settle";
import { cancelPayout } from "../payouts/shared";
import {
  applyTransition,
  inTransaction,
  loadParticipantBooking,
  maskForParticipants,
  postBookingMessage,
  releaseDateHold,
  type BookingDoc,
} from "./lifecycle";

/** Razorpay can't refund less than ₹1. */
const MIN_REFUND_PAISE = 100;
const DAY_MS = 24 * 60 * 60 * 1_000;

function refundBand(eventStartsAt: Date, now: Date): "full" | "half" | "none" {
  const timeLeft = eventStartsAt.valueOf() - now.valueOf();
  if (timeLeft >= 7 * DAY_MS) return "full";
  if (timeLeft >= 2 * DAY_MS) return "half";
  return "none";
}

async function refundDecision(booking: BookingDoc, role: MarketplaceRole, now: Date, session: ClientSession) {
  const decision = computeRefund({
    cancelledBy: role,
    eventStartsAt: booking.eventStartsAt,
    now,
    fees: booking.feeSnapshot as BookingFees,
  });
  const held = await heldPayment(booking._id, session);
  const due = held ? Math.min(decision.refundPaise, held.refundablePaise) : 0;
  const needsManualReview = due >= MIN_REFUND_PAISE
    && Boolean(await RefundModel.exists({ razorpayPaymentId: held!.payment.razorpayPaymentId }).session(session));
  return {
    decision,
    held,
    due,
    needsManualReview,
    refundPaise: due >= MIN_REFUND_PAISE && !needsManualReview ? due : 0,
  };
}

export interface CancellationPreview {
  refundPaise: number;
  band: "full" | "half" | "none";
  daysBeforeEvent: number;
  requiresTypedConfirmation: boolean;
  paymentCollected: boolean;
  needsManualReview: boolean;
}

/** The preview uses the same held-funds and refund decision as cancellation, without writing. */
export async function previewCancellation(
  user: AuthenticatedUser,
  bookingId: string,
  now = new Date(),
): Promise<CancellationPreview> {
  return inTransaction(async (session) => {
    const { booking, role } = await loadParticipantBooking(user, bookingId, session);
    if (role !== "client") throw new DomainError("forbidden", "Only the client can preview this refund.");
    assertCanCancel(booking as { status: string; eventStartsAt: Date }, now);
    const result = await refundDecision(booking, role, now, session);
    const timeLeft = booking.eventStartsAt.valueOf() - now.valueOf();
    return {
      refundPaise: result.refundPaise,
      band: refundBand(booking.eventStartsAt, now),
      daysBeforeEvent: Math.max(0, Math.floor(timeLeft / DAY_MS)),
      requiresTypedConfirmation: timeLeft < 7 * DAY_MS,
      paymentCollected: Boolean(result.held),
      needsManualReview: result.needsManualReview,
    };
  });
}

function stored(booking: BookingDoc): CancellationResult {
  return {
    status: "cancelled",
    refundPaise: booking.cancellation?.refundPaise ?? 0,
    strike: booking.cancellation?.strike ?? false,
    profilePaused: booking.cancellation?.profilePaused ?? false,
  };
}

/** Counts this cancellation. At the limit the profile comes down until staff have looked. */
async function addStrike(artistId: Types.ObjectId, now: Date, session: ClientSession): Promise<boolean> {
  await UserModel.updateOne({ _id: artistId }, { $inc: { strikes: 1 } }, { session }).exec();
  const since = new Date(now.valueOf() - ARTIST_STRIKE_WINDOW_DAYS * 24 * 60 * 60 * 1_000);
  const earlier = await BookingModel.countDocuments({
    artistId,
    "cancellation.strike": true,
    "cancellation.at": trusted({ $gte: since }),
  }).session(session).exec();
  if (earlier + 1 < ARTIST_STRIKE_LIMIT) return false;

  const profile = await ArtistProfileModel.findOneAndUpdate(
    { userId: artistId },
    { $set: { status: "paused", staffHold: true, publishedAt: null } },
    { session, returnDocument: "after" },
  ).select("_id").lean<{ _id: Types.ObjectId }>().exec();
  if (!profile) return false;
  const review = { reporterId: artistId, targetType: "artist_profile", targetId: profile._id, reason: "cancellation_strikes", status: "open" };
  await ReportModel.updateOne(review, {
    $setOnInsert: { ...review, details: `${ARTIST_STRIKE_LIMIT} artist cancellations in ${ARTIST_STRIKE_WINDOW_DAYS} days. Profile paused for review.` },
  }, { upsert: true, session }).exec();
  await notify({
    userId: String(artistId),
    type: "profile_action_needed",
    title: "Your profile is paused for review",
    body: `You've cancelled ${ARTIST_STRIKE_LIMIT} bookings in ${ARTIST_STRIKE_WINDOW_DAYS} days. Cultgig will review it and get in touch.`,
    link: "/support",
    session,
  });
  await alertAdmins({
    key: `strikes:${String(artistId)}:${now.valueOf()}`,
    title: "An artist's profile needs review",
    message: "Paused after repeated cancellations.",
    userId: artistId,
    session,
  });
  return true;
}

/**
 * Cancel before the event starts. The refund follows `computeRefund`; the artist's payout is
 * cancelled either way. Calling it again returns what happened the first time.
 */
export async function cancelBooking(
  user: AuthenticatedUser,
  bookingId: string,
  reason: string,
  { gateway = null, now = new Date() }: { gateway?: RazorpayGateway | null; now?: Date } = {},
): Promise<CancellationResult> {
  const outcome = await inTransaction(async (session) => {
    const { booking, role } = await loadParticipantBooking(user, bookingId, session);
    if (booking.status === "cancelled") return { result: stored(booking), refundId: null };
    assertCanCancel(booking as { status: string; eventStartsAt: Date }, now);
    const given = reason.trim();
    if (given.length < 5 || given.length > 500) {
      throw new DomainError("invalid_input", "Give a reason in 5 to 500 characters.");
    }

    const { decision, held, due, needsManualReview: byHand, refundPaise } = await refundDecision(booking, role, now, session);
    // A payment already refunded in part (from the Razorpay Dashboard) is finished off by staff.
    const shared = await maskForParticipants(booking, given, session);

    const profilePaused = role === "artist" && await addStrike(booking.artistId, now, session);
    applyTransition(booking, "cancelled", { actor: role, actorId: user.id, now, reason: shared });
    booking.cancellation = { refundPaise, strike: decision.artistStrike, profilePaused, at: now };
    let refundId: string | null = null;
    if (held && refundPaise) {
      refundId = await queuePlannedRefund(held, refundPaise, `Cancelled by the ${role}.`, session);
      booking.paymentStatus = "refund_pending";
    }
    await booking.save({ session });
    await releaseDateHold(booking, session);
    await cancelPayout(booking._id, session);

    if (byHand) {
      await alertAdmins({
        key: `cancel-refund:${bookingId}`,
        message: `A cancelled booking had an earlier refund. Refund ${formatPaise(due)} from the Razorpay Dashboard.`,
        bookingId: booking._id,
        session,
      });
    }
    const money = !held
      ? "No payment had been taken."
      : byHand
        ? "Cultgig will check the refund and send what's due to the client."
      : refundPaise
        ? `${formatPaise(refundPaise)} is being refunded to the client.`
        : "No refund is due under the cancellation policy.";
    const body = `Booking cancelled by the ${role}. Reason: ${shared} ${money}`;
    await postBookingMessage(booking, body, [booking.artistId, booking.clientId], session);
    for (const userId of [booking.artistId, booking.clientId]) {
      await notify({
        userId: String(userId),
        type: "booking",
        title: "Booking cancelled",
        body: `${booking.eventDate} · ${money}`,
        link: `/bookings/${bookingId}`,
        dedupeKey: `booking:${bookingId}:cancelled`,
        session,
      });
    }
    return { result: stored(booking), refundId };
  });

  // Sent after the commit. A failure leaves it pending for the reconcile job.
  if (outcome.refundId) await submitRefund(outcome.refundId, gateway, now);
  return outcome.result;
}

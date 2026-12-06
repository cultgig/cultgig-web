import { trusted } from "../../lib/db";
import { Types, type ClientSession } from "mongoose";
import { formatPaise } from "../../../../src/domain/money";
import { decideCapturedPayment } from "../../../../src/domain/payments";
import type { BookingLifecycleStatus } from "../../../../src/types/marketplace";
import { env } from "../../config/env";
import { DomainError } from "../../lib/errors";
import { logger } from "../../lib/logger";
import {
  ArtistProfileModel,
  BlockedDateModel,
  BookingModel,
  ConversationModel,
  PaymentModel,
  PayoutModel,
  RefundModel,
} from "../../models/Marketplace";
import {
  applyTransition,
  bookingConversationFilter,
  inTransaction,
  postBookingMessage,
  releaseDateHold,
  type BookingDoc,
} from "../bookings/lifecycle";
import { unlockContactsForConfirmedBooking } from "../chat/actions";
import { notify } from "../notifications";
import { cancelPayout } from "../payouts/shared";
import { alertAdmins } from "./alerts";
import { RazorpayError, type RazorpayGateway, type RazorpayPaymentEntity, type RazorpayRefundEntity } from "./gateway";

/**
 * The only code that moves money state. The webhook and the reconcile job both come through here,
 * inside a transaction, and every branch checks what is already stored so repeats change nothing.
 */

export interface SettleContext {
  session: ClientSession;
  now: Date;
  eventId: string;
}

export interface SettleOutcome {
  changed: boolean;
  /** Refunds to send to Razorpay once the transaction has committed. */
  refundIds: string[];
  /** Route payouts whose held transfer can be made once the transaction has committed. */
  transferPayoutIds?: string[];
}

export const NOTHING: SettleOutcome = { changed: false, refundIds: [] };
const CHANGED: SettleOutcome = { changed: true, refundIds: [] };

const SETTLED = ["paid", "refund_pending", "refunded"];
const LIVE_STATUSES = ["confirmed", "in_progress", "completion_pending", "disputed"];

// Mongoose can't infer types for these models; see BookingDoc.
type PaymentDoc = any; // any: see above

async function tell(
  booking: BookingDoc,
  to: "artist" | "client",
  type: "booking_confirmed" | "booking",
  key: string,
  title: string,
  body: string,
  session: ClientSession,
): Promise<void> {
  await notify({
    userId: String(to === "artist" ? booking.artistId : booking.clientId),
    type,
    title,
    body: `${booking.eventDate} · ${body}`,
    link: `/bookings/${String(booking._id)}`,
    dedupeKey: `booking:${String(booking._id)}:${key}`,
    session,
  });
}

/** True when some other order of this booking holds the money that counts. */
async function paidElsewhere(payment: PaymentDoc, session: ClientSession): Promise<boolean> {
  return Boolean(await PaymentModel.exists({
    bookingId: payment.bookingId,
    status: "paid",
    _id: trusted({ $ne: payment._id }),
  }).session(session));
}

async function queueRefund(
  payment: PaymentDoc,
  razorpayPaymentId: string,
  amountPaise: number,
  reason: string,
  session: ClientSession,
): Promise<string | null> {
  if (await RefundModel.exists({ razorpayPaymentId }).session(session)) return null;
  const [refund] = await RefundModel.create([{
    bookingId: payment.bookingId,
    paymentId: payment._id,
    razorpayPaymentId,
    amountPaise,
    reason,
    status: "pending",
  }], { session });
  return String(refund!._id);
}

/** Money still held for a booking that a cancellation or a dispute can give back. */
export async function heldPayment(bookingId: Types.ObjectId, session: ClientSession | null = null) {
  const payment: PaymentDoc = await PaymentModel.findOne({ bookingId, status: "paid" }).session(session).exec();
  if (!payment) return null;
  const refundablePaise = Number(payment.capturedPaise || payment.amountPaise) - Number(payment.refundedPaise ?? 0);
  return { payment, refundablePaise };
}

/**
 * Record a decided refund. The caller sends it with `submitRefund` after the transaction commits;
 * the reconcile job sends anything that gets missed.
 */
export async function queuePlannedRefund(
  held: { payment: PaymentDoc; refundablePaise: number },
  amountPaise: number,
  reason: string,
  session: ClientSession,
): Promise<string> {
  const { payment, refundablePaise } = held;
  const refundId = await queueRefund(payment, payment.razorpayPaymentId, amountPaise, reason, session);
  if (!refundId) {
    throw new DomainError("conflict", "This payment already has a refund. Handle the rest from the Razorpay Dashboard.");
  }
  await RefundModel.updateOne({ _id: refundId }, { $set: { planned: true } }, { session }).exec();
  if (amountPaise >= refundablePaise) {
    payment.status = "refund_pending";
    await payment.save({ session });
  }
  return refundId;
}

/** The hold placed when the offer was accepted becomes the booking itself. */
async function convertDateHold(booking: BookingDoc, session: ClientSession): Promise<void> {
  const converted = await BlockedDateModel.updateMany(
    { bookingId: booking._id, reason: "hold" },
    { $set: { reason: "booking", note: "Booked" } },
    { session },
  ).exec();
  if (converted.matchedCount) return;
  const profile = await ArtistProfileModel.findOne({ userId: booking.artistId }).select("_id").session(session).lean().exec();
  if (!profile) return;
  await BlockedDateModel.updateOne(
    { artistId: profile._id, date: booking.eventDate, reason: "booking", bookingId: booking._id },
    { $setOnInsert: { note: "Booked" } },
    { upsert: true, session },
  ).exec();
}

async function confirmBooking(booking: BookingDoc, payment: PaymentDoc, { session, now }: SettleContext): Promise<string[]> {
  applyTransition(booking, "confirmed", { actor: "system", actorId: null, now, reason: "Payment received." });
  booking.paymentStatus = "paid";
  await booking.save({ session });
  await convertDateHold(booking, session);

  const transferPayoutIds: string[] = [];
  if (!await PayoutModel.exists({ bookingId: booking._id }).session(session)) {
    const [payout] = await PayoutModel.create([{
      bookingId: booking._id,
      artistId: booking.artistId,
      amountPaise: booking.feeSnapshot.artistPayoutPaise,
      mode: env.PAYOUT_MODE,
      status: "held",
      releaseAfter: null,
    }], { session });
    if (env.PAYOUT_MODE === "route") transferPayoutIds.push(String(payout!._id));
  }

  // Posts the "confirmed" system message itself when it finds a locked thread.
  if (!await unlockContactsForConfirmedBooking(String(booking._id), session)) {
    await postBookingMessage(
      booking,
      "Booking confirmed. Contact details are now unlocked.",
      [booking.artistId, booking.clientId],
      session,
    );
    await ConversationModel.updateMany(bookingConversationFilter(booking), { $set: { contactsUnlocked: true } }, { session }).exec();
  }

  await tell(booking, "artist", "booking_confirmed", "confirmed", "Booking confirmed: the client has paid",
    "Payment is in. Contact details are on the booking.", session);
  await tell(booking, "client", "booking_confirmed", "confirmed", "Booking confirmed",
    `We received ${formatPaise(payment.amountPaise)}. Contact details are on the booking.`, session);
  // The receipt is always in the app; the email only goes if today's email quota allows it.
  await notify({
    userId: String(booking.clientId),
    type: "payment_receipt",
    title: "Your Cultgig payment receipt",
    body: `${booking.eventDate} · Receipt for ${formatPaise(booking.feeSnapshot.clientTotalPaise)}. Open it to view or print.`,
    link: `/client/payments/${String(booking._id)}/receipt`,
    dedupeKey: `booking:${String(booking._id)}:receipt`,
    session,
  });
  return transferPayoutIds;
}

async function refundUnwantedPayment(
  booking: BookingDoc,
  payment: PaymentDoc,
  entity: RazorpayPaymentEntity,
  reason: string,
  { session, now }: SettleContext,
): Promise<SettleOutcome> {
  const elsewhere = await paidElsewhere(payment, session);
  payment.status = "refund_pending";
  await payment.save({ session });
  if (booking.status === "awaiting_payment") {
    applyTransition(booking, "cancelled", { actor: "system", actorId: null, now, reason });
    await releaseDateHold(booking, session);
  }
  if (!elsewhere) booking.paymentStatus = "refund_pending";
  await booking.save({ session });
  const refundId = await queueRefund(payment, entity.id, entity.amount, reason, session);

  const amount = formatPaise(entity.amount);
  await postBookingMessage(booking, `${reason} A full refund is being started.`, [booking.artistId, booking.clientId], session);
  await tell(booking, "client", "booking", `refund-started:${entity.id}`, "Your payment is being refunded",
    `${reason} We're returning ${amount} to how you paid. It usually takes 5–7 working days.`, session);
  await tell(booking, "artist", "booking", `refund-started:${entity.id}`, "A client payment is being refunded",
    `${reason} ${elsewhere ? "Your booking isn't affected." : "This booking is not confirmed."}`, session);
  return { changed: true, refundIds: refundId ? [refundId] : [] };
}

export async function applyCapturedPayment(entity: RazorpayPaymentEntity, context: SettleContext): Promise<SettleOutcome> {
  const { session, now, eventId } = context;
  if (!entity.order_id) return NOTHING;
  const payment: PaymentDoc = await PaymentModel.findOne({ razorpayOrderId: entity.order_id }).session(session).exec();
  const booking: BookingDoc | null = payment
    ? await BookingModel.findById(payment.bookingId).session(session).exec()
    : null;
  if (!payment || !booking) {
    // Orders are stored before the browser learns their id, so this one was never payable here.
    logger.warn({ eventId, orderId: entity.order_id }, "Captured payment for an unknown order.");
    return NOTHING;
  }

  if (SETTLED.includes(payment.status)) {
    if (payment.razorpayPaymentId === entity.id) return NOTHING;
    const refundId = await queueRefund(payment, entity.id, entity.amount, "A second payment arrived for the same order.", session);
    if (!refundId) return NOTHING;
    await alertAdmins({ key: `second-payment:${entity.id}`, message: "A second payment arrived for one order and is being refunded.", bookingId: booking._id, session });
    return { changed: true, refundIds: [refundId] };
  }
  if (payment.flagReason && payment.razorpayPaymentId === entity.id) return NOTHING;

  payment.razorpayPaymentId = entity.id;
  payment.capturedPaise = entity.amount;
  payment.capturedAt = now;
  payment.lastEventId = eventId;

  const returned = entity.amount_refunded ?? 0;
  if (returned >= entity.amount && entity.amount > 0) {
    // Already sent back outside Cultgig before we ever saw it arrive.
    payment.status = "refunded";
    payment.refundedPaise = returned;
    await payment.save({ session });
    if (!await paidElsewhere(payment, session)) booking.paymentStatus = "refunded";
    await booking.save({ session });
    await alertAdmins({ key: `refunded-early:${entity.id}`, message: "A payment was refunded before it could confirm its booking.", bookingId: booking._id, session });
    return CHANGED;
  }

  const decision = returned > 0
    ? { action: "flag" as const, reason: "Part of the payment was refunded before the booking was confirmed." }
    : decideCapturedPayment({
      amountPaise: entity.amount,
      currency: entity.currency,
      expectedPaise: payment.amountPaise,
      bookingStatus: booking.status as BookingLifecycleStatus,
      awaitingPaymentUntil: booking.awaitingPaymentUntil,
      paidAt: new Date(entity.created_at * 1_000),
    });

  if (decision.action === "flag") {
    payment.status = "captured";
    payment.flagReason = decision.reason;
    await payment.save({ session });
    await alertAdmins({ key: `flagged:${entity.id}`, message: `${decision.reason} The booking was not confirmed.`, bookingId: booking._id, session });
    return CHANGED;
  }
  if (decision.action === "refund") return refundUnwantedPayment(booking, payment, entity, decision.reason, context);

  payment.status = "paid";
  await payment.save({ session });
  return { ...CHANGED, transferPayoutIds: await confirmBooking(booking, payment, context) };
}

export async function applyFailedPayment(entity: RazorpayPaymentEntity, { session, eventId }: SettleContext): Promise<SettleOutcome> {
  if (!entity.order_id) return NOTHING;
  const payment: PaymentDoc = await PaymentModel.findOne({ razorpayOrderId: entity.order_id }).session(session).exec();
  // Events can arrive out of order: a failure never undoes money that arrived.
  if (!payment || payment.flagReason || SETTLED.includes(payment.status) || payment.status === "failed") return NOTHING;
  payment.status = "failed";
  payment.lastEventId = eventId;
  await payment.save({ session });

  const booking: BookingDoc | null = await BookingModel.findById(payment.bookingId).session(session).exec();
  if (booking?.status === "awaiting_payment") {
    booking.paymentStatus = "failed";
    await booking.save({ session });
    await tell(booking, "client", "booking", `payment-failed:${entity.id}`, "Your payment didn't go through",
      "Nothing was confirmed. You can try again from the booking.", session);
  }
  return CHANGED;
}

function refundRecordIdFrom(notes: unknown): string | null {
  const value = (notes as { refundRecordId?: unknown } | null)?.refundRecordId;
  return typeof value === "string" && Types.ObjectId.isValid(value) ? value : null;
}

/** `refund.processed`, `refund.failed`, and the same facts fetched by the API. */
export async function applyRefund(entity: RazorpayRefundEntity, { session }: SettleContext): Promise<SettleOutcome> {
  let refund: PaymentDoc = await RefundModel.findOne({ razorpayRefundId: entity.id }).session(session).exec();
  const recordId = refundRecordIdFrom(entity.notes);
  if (!refund && recordId) refund = await RefundModel.findById(recordId).session(session).exec();
  const payment: PaymentDoc = refund
    ? await PaymentModel.findById(refund.paymentId).session(session).exec()
    : await PaymentModel.findOne({ razorpayPaymentId: entity.payment_id }).session(session).exec();
  if (!payment) {
    logger.warn({ refundId: entity.id }, "Refund event for an unknown payment.");
    return NOTHING;
  }
  const booking: BookingDoc | null = await BookingModel.findById(payment.bookingId).session(session).exec();
  if (!booking) return NOTHING;
  if (!refund) {
    // Started outside Cultgig, for example from the Razorpay Dashboard.
    [refund] = await RefundModel.create([{
      bookingId: payment.bookingId,
      paymentId: payment._id,
      razorpayPaymentId: entity.payment_id,
      razorpayRefundId: entity.id,
      amountPaise: entity.amount,
      reason: "Refunded from the Razorpay Dashboard.",
      status: "pending",
    }], { session });
  }
  if (refund.status === "processed") return NOTHING;

  const idWasNew = refund.razorpayRefundId !== entity.id;
  refund.razorpayRefundId = entity.id;
  if (entity.status === "failed") {
    if (refund.status === "failed") return NOTHING;
    refund.status = "failed";
    await refund.save({ session });
    await alertAdmins({ key: `refund-failed:${String(refund._id)}`, message: "Razorpay could not process a refund.", bookingId: booking._id, session });
    return CHANGED;
  }
  if (entity.status !== "processed") {
    await refund.save({ session });
    return { changed: idWasNew, refundIds: [] };
  }

  refund.status = "processed";
  await refund.save({ session });
  // A refunded duplicate leaves the booking's real payment alone.
  if (refund.razorpayPaymentId === payment.razorpayPaymentId) {
    const processed = await RefundModel.find({ paymentId: payment._id, razorpayPaymentId: payment.razorpayPaymentId, status: "processed" })
      .select("amountPaise")
      .session(session)
      .lean()
      .exec();
    payment.refundedPaise = processed.reduce((total, row) => total + Number(row.amountPaise), 0);
    const full = payment.refundedPaise >= (payment.capturedPaise || payment.amountPaise);
    if (full) {
      payment.status = "refunded";
      if (!await paidElsewhere(payment, session)) {
        booking.paymentStatus = "refunded";
        await booking.save({ session });
        // The refund alert below puts a person on any payout already sent.
        await cancelPayout(booking._id, session);
      }
    }
    await payment.save({ session });
    // A cancelled booking whose planned part-refund has gone through is settled.
    if (!full && booking.status === "cancelled" && booking.paymentStatus === "refund_pending") {
      booking.paymentStatus = "refunded";
      await booking.save({ session });
    }
    if (!refund.planned && (!full || LIVE_STATUSES.includes(booking.status))) {
      await alertAdmins({
        key: `refund-review:${String(refund._id)}`,
        message: full ? "A live booking was refunded in full." : "A payment was partly refunded.",
        bookingId: booking._id,
        session,
      });
    }
  }

  await tell(booking, "client", "booking", `refund-done:${String(refund._id)}`, "Refund processed",
    `${formatPaise(refund.amountPaise)} is on its way back to you.`, session);
  await tell(booking, "artist", "booking", `refund-done:${String(refund._id)}`, "Client refund processed",
    `${formatPaise(refund.amountPaise)} was returned to the client.`, session);
  return CHANGED;
}

/**
 * Ask Razorpay to send the money back. Safe to repeat: the refund record's id is the idempotency
 * key. A refund that can't be sent now stays pending for the reconcile job.
 */
export async function submitRefund(refundId: string, gateway: RazorpayGateway | null, now = new Date()): Promise<boolean> {
  if (!gateway) return false;
  const refund = await RefundModel.findOneAndUpdate(
    { _id: refundId, status: "pending", razorpayRefundId: "" },
    { $set: { lastAttemptAt: now } },
    { returnDocument: "after" },
  ).lean<{ _id: Types.ObjectId; bookingId: Types.ObjectId; razorpayPaymentId: string; amountPaise: number }>().exec();
  if (!refund) return false;
  try {
    const entity = await gateway.createRefund({
      paymentId: refund.razorpayPaymentId,
      amountPaise: refund.amountPaise,
      idempotencyKey: String(refund._id),
      notes: { refundRecordId: String(refund._id), bookingId: String(refund.bookingId) },
    });
    await inTransaction((session) => applyRefund(entity, { session, now, eventId: "refund-api" }));
    return true;
  } catch (error) {
    logger.error({ refundId, error: error instanceof Error ? error.message : "Unknown error" }, "Could not start a refund.");
    // A 400 won't get better by repeating it.
    if (error instanceof RazorpayError && error.statusCode === 400) {
      await RefundModel.updateOne({ _id: refund._id, status: "pending" }, { $set: { status: "failed" } }).exec();
      await alertAdmins({ key: `refund-rejected:${refundId}`, message: "Razorpay refused a refund. Refund it from the Dashboard.", bookingId: refund.bookingId });
    }
    return false;
  }
}

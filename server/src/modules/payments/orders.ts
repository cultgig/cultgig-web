import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import { assertPayable, chargeablePaise } from "../../../../src/domain/payments";
import type { PaymentOrder, PaymentVerification } from "../../../../src/services/backend/types";
import type { BookingLifecycleStatus, PaymentStatus } from "../../../../src/types/marketplace";
import { env } from "../../config/env";
import { LEGAL_VERSIONS } from "../../../../src/domain/legalVersions.js";
import { DomainError } from "../../lib/errors";
import { acquireLock, releaseLock } from "../../lib/lease";
import { logger } from "../../lib/logger";
import type { AuthenticatedUser } from "../../middleware/auth";
import { BookingModel, PaymentModel } from "../../models/Marketplace";
import { inTransaction, participantRole, type BookingDoc } from "../bookings/lifecycle";
import { alertAdmins } from "./alerts";
import { RazorpayError, verifyHmacSignature, type RazorpayGateway, type RazorpayOrder } from "./gateway";

const LEASE_MS = 30_000;

async function loadOwnBooking(user: AuthenticatedUser, bookingId: string): Promise<BookingDoc> {
  const booking: BookingDoc | null = await BookingModel.findById(new Types.ObjectId(bookingId)).exec();
  if (!booking) throw new DomainError("not_found", "Booking not found.");
  if (participantRole(user, booking) !== "client") {
    throw new DomainError("forbidden", "Only the client can pay for this booking.");
  }
  return booking;
}

/**
 * Razorpay refuses a second order with the same receipt. That happens when an earlier call created
 * the order but we never stored it, so find that one and use it.
 */
async function createOrReuseRemoteOrder(
  gateway: RazorpayGateway,
  bookingId: string,
  amountPaise: number,
): Promise<RazorpayOrder> {
  try {
    return await gateway.createOrder({ amountPaise, receipt: bookingId, notes: { bookingId } });
  } catch (error) {
    if (!(error instanceof RazorpayError) || error.statusCode !== 400) throw error;
    const existing = (await gateway.findOrdersByReceipt(bookingId)).find((order) =>
      order.receipt === bookingId && order.amount === amountPaise && order.currency === "INR" && order.status !== "paid");
    if (!existing) throw error;
    return existing;
  }
}

/** The amount always comes from the stored booking; the browser only names the booking. */
export async function createPaymentOrder(
  user: AuthenticatedUser,
  bookingId: string,
  gateway: RazorpayGateway | null,
  now = new Date(),
): Promise<PaymentOrder> {
  const booking = await loadOwnBooking(user, bookingId);
  // Live keys need a deliberate switch; test keys work as soon as they are set.
  if (!gateway || (gateway.keyId.startsWith("rzp_live_") && env.PAYMENTS_ENABLED !== "true")) {
    throw new DomainError("not_configured", "Online payment isn't available yet.");
  }
  assertPayable(booking as { status: BookingLifecycleStatus; awaitingPaymentUntil: Date | null }, now);

  const amountPaise = chargeablePaise(booking.agreedPaise, booking.feeSnapshot.clientTotalPaise);
  if (amountPaise === null) {
    await alertAdmins({ key: `fees:${bookingId}`, message: "Stored fees don't match the agreed amount, so payment is blocked.", bookingId: booking._id });
    throw new DomainError("conflict", "We couldn't confirm the amount for this booking. Support has been told.");
  }
  if (await PaymentModel.exists({ bookingId: booking._id, $or: [{ status: "paid" }, { flagReason: trusted({ $gt: "" }), status: "captured" }] })) {
    throw new DomainError("conflict", "A payment for this booking is already with us. Please don't pay again.");
  }

  const leaseName = `paymentOrder:${bookingId}`;
  const lease = await acquireLock(leaseName, now, new Date(now.valueOf() + LEASE_MS));
  if (!lease) throw new DomainError("conflict", "Your payment is being set up. Try again in a moment.");
  try {
    const open = await PaymentModel.findOne({
      bookingId: booking._id,
      amountPaise,
      status: trusted({ $in: ["created", "pending", "failed"] }),
    }).sort({ _id: -1 }).select("razorpayOrderId").lean<{ razorpayOrderId: string }>().exec();

    const orderId = open?.razorpayOrderId
      ?? (await createOrReuseRemoteOrder(gateway, bookingId, amountPaise)).id;

    await inTransaction(async (session) => {
      const current = await BookingModel.findById(booking._id).session(session).exec();
      assertPayable(current as { status: BookingLifecycleStatus; awaitingPaymentUntil: Date | null }, now);
      await PaymentModel.updateOne(
        { razorpayOrderId: orderId },
        {
          $set: {
            status: "pending",
            pendingSince: now,
            lastReconciledAt: null,
            termsVersion: LEGAL_VERSIONS.terms,
            refundPolicyVersion: LEGAL_VERSIONS.refunds,
            consentAcceptedAt: now,
          },
          $setOnInsert: { bookingId: booking._id, amountPaise },
        },
        { upsert: true, session, runValidators: true },
      ).exec();
      current!.paymentStatus = "pending";
      await current!.save({ session });
    });

    return { orderId, amountPaise, currency: "INR", keyId: gateway.keyId };
  } catch (error) {
    if (!(error instanceof RazorpayError)) throw error;
    logger.error({ bookingId, status: error.statusCode, error: error.message }, "Razorpay order creation failed.");
    throw new DomainError("not_configured", "We couldn't start the payment. Please try again.");
  } finally {
    await releaseLock(leaseName, lease);
  }
}

/**
 * Tells the browser whether the checkout response is genuine, and where the booking stands now.
 * Reads only: a booking is confirmed by the webhook, never by this.
 */
export async function verifyCheckout(
  user: AuthenticatedUser,
  input: { orderId: string; paymentId: string; signature: string },
  gateway: RazorpayGateway | null,
): Promise<PaymentVerification> {
  if (!gateway) throw new DomainError("not_configured", "Online payment isn't available yet.");
  const payment = await PaymentModel.findOne({ razorpayOrderId: input.orderId })
    .select("bookingId razorpayOrderId")
    .lean<{ bookingId: Types.ObjectId; razorpayOrderId: string }>()
    .exec();
  // The order id signed is the one we stored, not whatever the browser says Checkout returned.
  if (!payment || !verifyHmacSignature(gateway.keySecret, `${payment.razorpayOrderId}|${input.paymentId}`, input.signature)) {
    throw new DomainError("invalid_input", "That payment response couldn't be verified.");
  }
  const booking = await loadOwnBooking(user, String(payment.bookingId));
  return {
    bookingId: String(booking._id),
    bookingStatus: booking.status as BookingLifecycleStatus,
    paymentStatus: booking.paymentStatus as PaymentStatus,
  };
}

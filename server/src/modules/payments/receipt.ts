import { Types } from "mongoose";
import { trusted } from "../../lib/db";
import type { PaymentReceipt } from "../../../../src/services/backend/types";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import { ArtistProfileModel, BookingModel, GigModel, InquiryModel, PaymentModel, RefundModel } from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { participantRole } from "../bookings/lifecycle";

const MONEY_IN = ["paid", "refund_pending", "refunded"];

/** Not a tax invoice number: it only identifies this receipt. */
export function receiptNumber(bookingId: string, paidAt: Date): string {
  const month = paidAt.toISOString().slice(0, 7).replace("-", "");
  return `CG-${month}-${bookingId.slice(-8).toUpperCase()}`;
}

/**
 * The client's own receipt. Every amount is read from the booking's stored fee snapshot, never from
 * the payment row or the browser, and nothing here reveals the artist's commission or payout.
 */
export async function getPaymentReceipt(user: AuthenticatedUser, bookingId: string): Promise<PaymentReceipt> {
  const booking = await BookingModel.findById(new Types.ObjectId(bookingId)).exec();
  if (!booking) throw new DomainError("not_found", "Receipt not found.");
  if (participantRole(user, booking) !== "client") throw new DomainError("forbidden", "Only the client can view this receipt.");

  const payment = await PaymentModel.findOne({ bookingId: booking._id, status: trusted({ $in: MONEY_IN }) })
    .sort({ capturedAt: -1 })
    .lean()
    .exec();
  if (!payment) throw new DomainError("not_found", "No payment has been received for this booking yet.");

  const [client, artist, gig, inquiry, refunds] = await Promise.all([
    UserModel.findById(booking.clientId).select("name").lean().exec(),
    ArtistProfileModel.findOne({ userId: booking.artistId }).select("displayName").lean().exec(),
    booking.gigId ? GigModel.findById(booking.gigId).select("title").lean().exec() : null,
    booking.inquiryId ? InquiryModel.findById(booking.inquiryId).select("eventTitle").lean().exec() : null,
    RefundModel.find({ bookingId: booking._id }).sort({ createdAt: 1 }).limit(20).lean().exec(),
  ]);

  const fees = booking.feeSnapshot;
  const paidAt: Date = payment.capturedAt ?? payment.updatedAt ?? booking.updatedAt;
  return {
    receiptNumber: receiptNumber(String(booking._id), paidAt),
    bookingId: String(booking._id),
    paidAt: paidAt.toISOString(),
    clientName: String(client?.name ?? ""),
    artistName: String(artist?.displayName ?? ""),
    eventTitle: String(gig?.title ?? inquiry?.eventTitle ?? "Marketplace booking"),
    eventDate: booking.eventDate,
    city: booking.city,
    agreedPaise: Number(fees.agreedPaise ?? booking.agreedPaise ?? 0),
    serviceFeePaise: Number(fees.clientFeePaise),
    totalPaise: Number(fees.clientTotalPaise),
    razorpayPaymentId: String(payment.razorpayPaymentId ?? ""),
    refunds: refunds.map((refund) => ({
      amountPaise: Number(refund.amountPaise),
      status: refund.status,
      reason: String(refund.reason ?? ""),
      at: new Date(refund.createdAt).toISOString(),
    })),
  };
}

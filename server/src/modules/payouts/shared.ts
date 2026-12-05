import { trusted } from "../../lib/db";
import type { ClientSession, Types } from "mongoose";
import { BookingModel, PayoutModel, ReportModel } from "../../models/Marketplace";
import { notify } from "../notifications";

// Mongoose can't infer types for these models; see BookingDoc.
export type PayoutDoc = any; // any: see above

/**
 * The artist gets nothing for this booking. A manual payout already paid stays paid; money still
 * in a Route transfer is queued to come back.
 */
export async function cancelPayout(bookingId: Types.ObjectId, session: ClientSession): Promise<void> {
  await PayoutModel.updateOne(
    { bookingId, razorpayTransferId: "", status: trusted({ $in: ["held", "releasable", "pending_manual", "failed"] }) },
    { $set: { status: "reversed" } },
    { session },
  ).exec();
  await PayoutModel.updateOne(
    { bookingId, razorpayTransferId: trusted({ $ne: "" }), status: trusted({ $ne: "reversed" }) },
    { $set: { status: "reversed", reversalDue: true } },
    { session },
  ).exec();
}

/** A disputed booking, or an open report from the client, freezes the payout. */
export async function isDisputeOpen(
  booking: { _id: Types.ObjectId; clientId: Types.ObjectId; status: string },
  session: ClientSession | null = null,
): Promise<boolean> {
  if (booking.status === "disputed") return true;
  return Boolean(await ReportModel.exists({
    targetType: "booking",
    targetId: booking._id,
    reporterId: booking.clientId,
    status: "open",
  }).session(session));
}

/** Null unless the booking is finished, still paid for, and undisputed. */
export async function releasableBooking(bookingId: Types.ObjectId, session: ClientSession | null = null) {
  const booking = await BookingModel.findById(bookingId)
    .select("clientId status paymentStatus")
    .session(session)
    .lean<{ _id: Types.ObjectId; clientId: Types.ObjectId; status: string; paymentStatus: string }>()
    .exec();
  if (!booking || booking.status !== "completed" || booking.paymentStatus !== "paid") return null;
  return await isDisputeOpen(booking, session) ? null : booking;
}

export async function tellArtist(
  payout: { _id: Types.ObjectId; artistId: Types.ObjectId; bookingId: Types.ObjectId },
  type: "payout_released" | "payout_paid",
  key: string,
  title: string,
  body: string,
  link = "/artist/earnings",
  session?: ClientSession,
): Promise<void> {
  await notify({
    userId: String(payout.artistId),
    type,
    title,
    body,
    link,
    dedupeKey: `payout:${String(payout._id)}:${key}`,
    session,
  });
}

import { trusted } from "../../lib/db";
import { Types, type ClientSession } from "mongoose";
import { AUTO_COMPLETE_HOURS, AWAITING_PAYMENT_HOURS, PAYOUT_HOLD_HOURS } from "../../../../src/domain/timers";
import { payoutReleaseAt } from "../../../../src/domain/payouts";
import { env } from "../../config/env";
import { logger } from "../../lib/logger";
import { BookingModel, PaymentModel, PayoutModel, ReportModel } from "../../models/Marketplace";
import { notify } from "../notifications";
import {
  applyTransition,
  inTransaction,
  postBookingMessage,
  recordCompletion,
  releaseDateHold,
  type BookingDoc,
} from "./lifecycle";

/**
 * Time-driven booking changes, run by the job runner. Each one re-reads the booking with the same
 * condition inside its transaction, so repeating or overlapping a run changes nothing twice.
 */

const BATCH = 200;

/** One bad record must not hold back the rest. The step fails only if nothing at all got through. */
async function eachBooking(
  filter: Record<string, unknown>,
  sort: Record<string, 1>,
  step: string,
  work: (booking: BookingDoc, session: ClientSession) => Promise<void>,
): Promise<number> {
  const due = await BookingModel.find(filter).sort(sort).limit(BATCH).select("_id").lean().exec();
  let changed = 0;
  let failed = 0;
  for (const { _id } of due) {
    try {
      const done = await inTransaction(async (session) => {
        const booking = await BookingModel.findOne({ $and: [{ _id }, filter] }).session(session).exec();
        if (!booking) return false;
        await work(booking, session);
        return true;
      });
      if (done) changed += 1;
    } catch (error) {
      failed += 1;
      logger.error({ step, bookingId: String(_id), error: error instanceof Error ? error.message : "Unknown error" }, "Booking job item failed.");
    }
  }
  if (failed && !changed) throw new Error(`${step} failed for ${failed} booking(s).`);
  return changed;
}

async function notifyBoth(
  booking: BookingDoc,
  key: string,
  title: string,
  body: string,
  session: ClientSession,
): Promise<void> {
  for (const userId of [booking.artistId, booking.clientId]) {
    await notify({
      userId: String(userId),
      type: "booking",
      title,
      body,
      link: `/bookings/${String(booking._id)}`,
      dedupeKey: `booking:${String(booking._id)}:${key}`,
      session,
    });
  }
}

export async function cancelUnpaidBookings(now = new Date()): Promise<number> {
  const overdue = {
    status: "awaiting_payment",
    awaitingPaymentUntil: trusted({ $ne: null, $lte: now }),
    paymentStatus: trusted({ $ne: "paid" }),
  };
  // Money may already have moved even though the booking was never confirmed; leave those alone.
  const candidates = await BookingModel.find(overdue).limit(BATCH).distinct("_id").exec();
  const withMoney = await PaymentModel.find({
    bookingId: trusted({ $in: candidates }),
    status: trusted({ $in: ["authorized", "captured", "paid"] }),
  }).distinct("bookingId").exec();

  return eachBooking(
    { ...overdue, _id: trusted({ $nin: withMoney }) },
    { awaitingPaymentUntil: 1 },
    "unpaidBookingsCancelled",
    async (booking, session) => {
      const reason = `Payment was not received within ${AWAITING_PAYMENT_HOURS} hours.`;
      applyTransition(booking, "cancelled", { actor: "system", actorId: null, now, reason });
      await booking.save({ session });
      await releaseDateHold(booking, session);
      await postBookingMessage(booking, `Booking cancelled. ${reason}`, [booking.artistId, booking.clientId], session);
      await notifyBoth(booking, "payment-expired", "Booking cancelled: payment window ended", `${booking.eventDate} · ${reason} The date has been released.`, session);
    },
  );
}

export async function startDueEvents(now = new Date()): Promise<number> {
  return eachBooking(
    { status: "confirmed", eventStartsAt: trusted({ $lte: now }) },
    { eventStartsAt: 1 },
    "eventsStarted",
    async (booking, session) => {
      applyTransition(booking, "in_progress", { actor: "system", actorId: null, now });
      await booking.save({ session });
    },
  );
}

export async function autoCompleteBookings(now = new Date()): Promise<number> {
  // A disputed booking is no longer `completion_pending`, so it is never picked up here.
  return eachBooking(
    { status: "completion_pending", completionDueAt: trusted({ $ne: null, $lte: now }) },
    { completionDueAt: 1 },
    "bookingsAutoCompleted",
    async (booking, session) => {
      const reason = `Completed automatically after ${AUTO_COMPLETE_HOURS} hours without a reply.`;
      applyTransition(booking, "completed", { actor: "system", actorId: null, now, reason });
      await booking.save({ session });
      await recordCompletion(booking, session);
      await postBookingMessage(booking, `Booking completed. ${reason}`, [booking.artistId, booking.clientId], session);
      await notifyBoth(booking, "auto-completed", "Booking completed", `${booking.eventDate} · ${reason}`, session);
    },
  );
}

/** Bookings whose client has a problem report open: their payout stays held. */
export async function bookingsWithClientReport(): Promise<Types.ObjectId[]> {
  const reports = await ReportModel.find({ targetType: "booking", status: "open" })
    .select("reporterId targetId")
    .limit(1_000)
    .lean()
    .exec();
  if (!reports.length) return [];
  const bookings = await BookingModel.find({ _id: trusted({ $in: reports.map((report) => report.targetId) }) })
    .select("clientId")
    .lean()
    .exec();
  const clientByBooking = new Map(bookings.map((booking) => [String(booking._id), String(booking.clientId)]));
  return reports
    .filter((report) => clientByBooking.get(String(report.targetId)) === String(report.reporterId))
    .map((report) => report.targetId as Types.ObjectId);
}

/** Marks payouts releasable. Moving the money is the next job step (modules/payouts/release). */
export async function releaseDuePayouts(now = new Date()): Promise<number> {
  const cutoff = new Date(now.valueOf() - PAYOUT_HOLD_HOURS * 60 * 60 * 1_000);
  const held = await bookingsWithClientReport();
  return eachBooking(
    {
      status: "completed",
      paymentStatus: "paid",
      payoutReleasableAt: null,
      completedAt: trusted({ $ne: null, $lte: cutoff }),
      _id: trusted({ $nin: held }),
    },
    { completedAt: 1 },
    "payoutsReleasable",
    async (booking, session) => {
      booking.payoutReleasableAt = now;
      await booking.save({ session });
      const payout = await PayoutModel.findOne({ bookingId: booking._id }).session(session).exec();
      if (!payout) {
        await PayoutModel.create([{
          bookingId: booking._id,
          artistId: booking.artistId,
          amountPaise: booking.feeSnapshot.artistPayoutPaise,
          mode: env.PAYOUT_MODE,
          status: "releasable",
          releaseAfter: payoutReleaseAt(booking.completedAt),
        }], { session });
      } else if (payout.status === "held") {
        payout.status = "releasable";
        payout.releaseAfter = payoutReleaseAt(booking.completedAt);
        payout.nextAttemptAt = null;
        await payout.save({ session });
      }
    },
  );
}

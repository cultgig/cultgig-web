import { Types } from "mongoose";
import { assertDisputeSplit, type DisputeDecision } from "../../../../src/domain/disputes";
import { formatPaise } from "../../../../src/domain/money";
import { env } from "../../config/env";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import { AuditLogModel, BookingModel, DisputeModel, PayoutModel, ReportModel } from "../../models/Marketplace";
import {
  applyTransition,
  inTransaction,
  postBookingMessage,
  recordCompletion,
  releaseDateHold,
  type BookingDoc,
} from "../bookings/lifecycle";
import { notify } from "../notifications";
import type { RazorpayGateway } from "../payments/gateway";
import { heldPayment, queuePlannedRefund, submitRefund } from "../payments/settle";
import { cancelPayout, type PayoutDoc } from "../payouts/shared";

export type DecisionInput = DisputeDecision & {
  bookingId: string;
  note: string;
  /** Required to refund after the artist was already paid: the money then comes from Cultgig. */
  acceptLoss?: boolean;
};

export interface DecisionResult {
  outcome: DisputeDecision["outcome"];
  refundPaise: number;
  artistPaise: number;
}

const SENT = ["released", "paid"];

/**
 * A staff decision, carried out by the same refund and payout machinery as everything else.
 * Repeating the same decision changes nothing.
 */
export async function decideDispute(
  admin: AuthenticatedUser,
  input: DecisionInput,
  { gateway = null, now = new Date() }: { gateway?: RazorpayGateway | null; now?: Date } = {},
): Promise<DecisionResult> {
  const done = await inTransaction(async (session) => {
    const booking: BookingDoc | null = await BookingModel.findById(input.bookingId).session(session).exec();
    if (!booking) throw new DomainError("not_found", "Booking not found.");
    const dispute = await DisputeModel.findOne({ bookingId: booking._id }).session(session).exec()
      ?? new DisputeModel({ bookingId: booking._id, openedBy: booking.clientId, reason: "Reported problem" });
    if (booking.status !== "disputed") {
      if (dispute.status === "resolved" && dispute.decision === input.outcome) {
        const result = { outcome: input.outcome, refundPaise: dispute.refundPaise, artistPaise: dispute.artistPaise };
        return { result, refundId: null };
      }
      throw new DomainError("conflict", "There is no open dispute on this booking.");
    }

    const payout: PayoutDoc = await PayoutModel.findOne({ bookingId: booking._id }).session(session).exec();
    const held = await heldPayment(booking._id, session);
    const sent = Boolean(payout && SENT.includes(payout.status));
    if (input.outcome !== "release" && !held) {
      throw new DomainError("conflict", "There is no online payment to refund on this booking.");
    }
    if (input.outcome === "split" && sent) {
      throw new DomainError("conflict", "The artist's money has already been sent, so it can't be split. Release or refund.");
    }
    if (input.outcome === "refund" && payout?.status === "paid" && !input.acceptLoss) {
      throw new DomainError("conflict", "The artist has already been paid. Confirm that Cultgig bears the refund.");
    }

    // A dispute raised after completion must not count the booking twice.
    const completedAt: Date | null = booking.completedAt ?? null;
    let refundPaise = 0;
    let artistPaise = payout?.amountPaise ?? Number(booking.feeSnapshot.artistPayoutPaise);
    let refundId: string | null = null;

    if (input.outcome === "refund") {
      applyTransition(booking, "cancelled", { actor: "admin", actorId: admin.id, now, reason: "Dispute decided: client refunded." });
      refundPaise = held!.refundablePaise;
      artistPaise = 0;
      refundId = await queuePlannedRefund(held!, refundPaise, "Dispute decided for the client.", session);
      booking.paymentStatus = "refund_pending";
      await releaseDateHold(booking, session);
      await cancelPayout(booking._id, session);
    } else {
      applyTransition(booking, "completed", { actor: "admin", actorId: admin.id, now, reason: "Dispute decided." });
      if (completedAt) booking.completedAt = completedAt;
      else await recordCompletion(booking, session);

      if (input.outcome === "split") {
        assertDisputeSplit(input, { refundablePaise: held!.refundablePaise, artistPayoutPaise: artistPaise });
        refundPaise = input.refundPaise;
        refundId = await queuePlannedRefund(held!, refundPaise, "Dispute decided: part refund.", session);
      }
      const amountChanged = input.outcome === "split" && input.artistPaise !== artistPaise;
      if (input.outcome === "split") artistPaise = input.artistPaise;

      if (held && !sent) {
        booking.payoutReleasableAt = now;
        const target = payout ?? new PayoutModel({
          bookingId: booking._id,
          artistId: booking.artistId,
          mode: env.PAYOUT_MODE,
        });
        if (target.status === "failed") target.razorpayTransferId = "";
        target.amountPaise = artistPaise;
        target.status = "releasable";
        target.releaseAfter = now;
        target.nextAttemptAt = null;
        // A transfer of the wrong size comes back first; an unchanged one need not.
        target.reversalDue = Boolean(target.razorpayTransferId) && amountChanged;
        await target.save({ session });
      }
    }
    await booking.save({ session });

    dispute.set({
      status: "resolved",
      decision: input.outcome,
      refundPaise,
      artistPaise,
      note: input.note.slice(0, 600),
      resolvedBy: new Types.ObjectId(admin.id),
      resolvedAt: now,
    });
    await dispute.save({ session });
    await ReportModel.updateMany(
      { targetType: "booking", targetId: booking._id, status: "open" },
      { $set: { status: "resolved", resolvedBy: new Types.ObjectId(admin.id) } },
      { session },
    ).exec();
    await AuditLogModel.create([{
      actorId: new Types.ObjectId(admin.id),
      action: "dispute.decided",
      targetType: "booking",
      targetId: booking._id,
      meta: { outcome: input.outcome, refundPaise, artistPaise, acceptLoss: Boolean(input.acceptLoss) },
    }], { session });

    const summary = input.outcome === "release"
      ? "Cultgig reviewed the dispute and released the payment to the artist."
      : input.outcome === "refund"
        ? `Cultgig reviewed the dispute and is refunding ${formatPaise(refundPaise)} to the client.`
        : `Cultgig reviewed the dispute: ${formatPaise(refundPaise)} is being refunded to the client and ${formatPaise(artistPaise)} goes to the artist.`;
    await postBookingMessage(booking, summary, [booking.artistId, booking.clientId], session);
    for (const userId of [booking.artistId, booking.clientId]) {
      await notify({
        userId: String(userId),
        type: "dispute_update",
        title: "Your dispute has been decided",
        body: summary,
        link: `/bookings/${input.bookingId}`,
        dedupeKey: `booking:${input.bookingId}:dispute-decided`,
        session,
      });
    }
    return { result: { outcome: input.outcome, refundPaise, artistPaise }, refundId };
  });

  if (done.refundId) await submitRefund(done.refundId, gateway, now);
  return done.result;
}

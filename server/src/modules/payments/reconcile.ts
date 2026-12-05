import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import { logger } from "../../lib/logger";
import { BookingModel, PaymentModel, RefundModel } from "../../models/Marketplace";
import { inTransaction } from "../bookings/lifecycle";
import type { RazorpayGateway, RazorpayPaymentEntity } from "./gateway";
import { applyCapturedPayment, applyFailedPayment, applyRefund, NOTHING, submitRefund, type SettleOutcome } from "./settle";

/**
 * Catches whatever a missed webhook or a sleeping server left behind, using the same handlers as
 * the webhook. Run by the job runner before unpaid bookings are cancelled.
 */

const AFTER_MS = 10 * 60 * 1_000;
/** Razorpay can authorise a payment days late (3 to 5, depending on which of its pages you read). */
const GIVE_UP_MS = 7 * 24 * 60 * 60 * 1_000;
/** Per run, so a backlog can't hold the job lease; the least recently checked go first. */
const BATCH = 25;

function captured(payment: RazorpayPaymentEntity): boolean {
  return payment.status === "captured" || (payment.status === "refunded" && Boolean(payment.amount_refunded));
}

async function settleOrder(payments: RazorpayPaymentEntity[], now: Date): Promise<SettleOutcome> {
  const successes = payments.filter(captured);
  const failures = payments.filter((payment) => payment.status === "failed");
  return inTransaction(async (session) => {
    const context = { session, now, eventId: "reconcile" };
    if (successes.length) {
      const refundIds: string[] = [];
      let changed = false;
      for (const payment of successes) {
        const outcome = await applyCapturedPayment(payment, context);
        changed ||= outcome.changed;
        refundIds.push(...outcome.refundIds);
      }
      return { changed, refundIds };
    }
    // An attempt still in progress means it's too early to call the order failed.
    return failures.length && failures.length === payments.length
      ? applyFailedPayment(failures[0]!, context)
      : NOTHING;
  });
}

export async function reconcilePayments(now: Date, gateway: RazorpayGateway | null): Promise<number> {
  if (!gateway) return 0;
  let changed = 0;
  let failed = 0;
  let succeeded = 0;
  const attempt = async (reference: Record<string, string>, work: () => Promise<boolean>) => {
    try {
      if (await work()) changed += 1;
      succeeded += 1;
    } catch (error) {
      failed += 1;
      logger.error({ ...reference, error: error instanceof Error ? error.message : "Unknown error" }, "Payment reconciliation failed.");
    }
  };

  // Bookings about to be cancelled for non-payment are checked however recent their order is.
  const overdue = await BookingModel.find({ status: "awaiting_payment", awaitingPaymentUntil: trusted({ $ne: null, $lte: now }) })
    .limit(200)
    .distinct("_id")
    .exec();
  const stale = await PaymentModel.find({
    status: trusted({ $in: ["created", "pending", "failed"] }),
    $or: [
      { pendingSince: trusted({ $gte: new Date(now.valueOf() - GIVE_UP_MS), $lte: new Date(now.valueOf() - AFTER_MS) }) },
      { bookingId: trusted({ $in: overdue }) },
    ],
  })
    .sort({ lastReconciledAt: 1, _id: 1 })
    .limit(BATCH)
    .select("razorpayOrderId")
    .lean<{ _id: Types.ObjectId; razorpayOrderId: string }[]>()
    .exec();

  for (const { _id, razorpayOrderId } of stale) {
    await PaymentModel.updateOne({ _id }, { $set: { lastReconciledAt: now } }).exec();
    await attempt({ orderId: razorpayOrderId }, async () => {
      const outcome = await settleOrder(await gateway.fetchOrderPayments(razorpayOrderId), now);
      for (const refundId of outcome.refundIds) await submitRefund(refundId, gateway, now);
      return outcome.changed;
    });
  }

  const refunds = await RefundModel.find({
    status: "pending",
    $or: [{ lastAttemptAt: null }, { lastAttemptAt: trusted({ $lte: new Date(now.valueOf() - AFTER_MS) }) }],
  })
    .sort({ lastAttemptAt: 1, _id: 1 })
    .limit(BATCH)
    .select("razorpayRefundId")
    .lean<{ _id: Types.ObjectId; razorpayRefundId?: string }[]>()
    .exec();

  for (const refund of refunds) {
    await attempt({ refundId: String(refund._id) }, async () => {
      // Never sent: send it. Sent but not heard back: ask how it went.
      if (!refund.razorpayRefundId) return submitRefund(String(refund._id), gateway, now);
      await RefundModel.updateOne({ _id: refund._id }, { $set: { lastAttemptAt: now } }).exec();
      const entity = await gateway.fetchRefund(refund.razorpayRefundId);
      return (await inTransaction((session) => applyRefund(entity, { session, now, eventId: "reconcile" }))).changed;
    });
  }

  if (failed && !succeeded) throw new Error(`Payment reconciliation failed for ${failed} record(s).`);
  return changed;
}

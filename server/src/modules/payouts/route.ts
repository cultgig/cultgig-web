import { Types, type ClientSession } from "mongoose";
import { formatPaise } from "../../../../src/domain/money";
import { acquireLock, releaseLock } from "../../lib/lease";
import { logger } from "../../lib/logger";
import { BookingModel, PaymentModel, PayoutModel } from "../../models/Marketplace";
import { alertAdmins } from "../payments/alerts";
import type { RazorpayGateway, RazorpayTransferEntity } from "../payments/gateway";
import { activatedAccountId } from "./methods";
import { isDisputeOpen, releasableBooking, tellArtist, type PayoutDoc } from "./shared";

/**
 * Razorpay Route transfers. Razorpay documents no idempotency key for a transfer made from a
 * payment, so every change here is made under a per-payout lease, after looking for earlier ones.
 */

const LOCK_MS = 2 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;
const SETTLEMENT_CHECK_MS = 6 * 60 * 60 * 1_000;

const statusOf = (transfer: RazorpayTransferEntity): string => transfer.status ?? transfer.transfer_status ?? "";
const isReversed = (transfer: RazorpayTransferEntity): boolean => statusOf(transfer) === "reversed";

async function underLease<T>(payoutId: string, now: Date, work: (payout: PayoutDoc) => Promise<T>): Promise<T | null> {
  const name = `payout:${payoutId}`;
  const owner = await acquireLock(name, now, new Date(now.valueOf() + LOCK_MS));
  if (!owner) return null;
  try {
    const payout = await PayoutModel.findById(payoutId).exec();
    return payout ? await work(payout) : null;
  } finally {
    await releaseLock(name, owner);
  }
}

/** An earlier transfer we made and may not have recorded, or a new one. */
async function findOrCreateTransfer(
  payout: PayoutDoc,
  accountId: string,
  onHold: boolean,
  gateway: RazorpayGateway,
): Promise<RazorpayTransferEntity> {
  const payment = await PaymentModel.findOne({ bookingId: payout.bookingId, status: "paid" })
    .select("razorpayPaymentId")
    .lean<{ razorpayPaymentId: string }>()
    .exec();
  if (!payment?.razorpayPaymentId) throw new Error("No captured payment to transfer from.");
  const payoutId = String(payout._id);
  const earlier = (await gateway.fetchPaymentTransfers(payment.razorpayPaymentId))
    .find((transfer) => (transfer.notes as { payoutId?: unknown } | null)?.payoutId === payoutId && !isReversed(transfer));
  return earlier ?? gateway.createTransfer({
    paymentId: payment.razorpayPaymentId,
    accountId,
    amountPaise: payout.amountPaise,
    onHold,
    notes: { payoutId, bookingId: String(payout.bookingId) },
  });
}

/**
 * Store the transfer id. If a refund reversed the payout while we were talking to Razorpay, queue the
 * money to come back. Returns whether the payout was still where we found it.
 */
async function recordTransfer(payout: PayoutDoc, from: "held" | "releasable", set: Record<string, unknown>, transferId: string): Promise<boolean> {
  const result = await PayoutModel.updateOne(
    { _id: payout._id, status: from },
    { $set: { ...set, razorpayTransferId: transferId } },
  ).exec();
  if (result.matchedCount) return true;
  await PayoutModel.updateOne({ _id: payout._id }, { $set: { razorpayTransferId: transferId } }).exec();
  await PayoutModel.updateOne({ _id: payout._id, status: "reversed" }, { $set: { reversalDue: true } }).exec();
  return false;
}

async function postpone(payoutId: Types.ObjectId, now: Date, delayMs = DAY_MS): Promise<void> {
  await PayoutModel.updateOne({ _id: payoutId }, { $set: { nextAttemptAt: new Date(now.valueOf() + delayMs) } }).exec();
}

async function reportFailure(payout: PayoutDoc, now: Date, step: string, error: unknown): Promise<void> {
  logger.error({ payoutId: String(payout._id), step, error: error instanceof Error ? error.message : "Unknown error" }, "Payout transfer failed.");
  await postpone(payout._id, now);
  await alertAdmins({
    key: `transfer-${step}:${String(payout._id)}`,
    message: `Razorpay refused a payout transfer (${step}). It will be tried again tomorrow.`,
    bookingId: payout.bookingId,
  });
}

export async function finishSetupNotice(payout: PayoutDoc, now: Date, link: string): Promise<void> {
  await tellArtist(payout, "payout_released", "setup",
    `Finish payout set-up to receive ${formatPaise(payout.amountPaise)}`,
    "Your booking is complete and the money is waiting for your payout details.", link);
  await postpone(payout._id, now);
}

/** At capture: move the artist's share to their linked account, held there. */
export async function ensureHeldTransfer(payoutId: string, gateway: RazorpayGateway | null, now = new Date()): Promise<boolean> {
  if (!gateway) return false;
  const done = await underLease(payoutId, now, async (payout) => {
    if (payout.mode !== "route" || payout.status !== "held" || payout.razorpayTransferId) return false;
    const accountId = await activatedAccountId(payout.artistId);
    const booking = await BookingModel.findById(payout.bookingId).select("clientId status paymentStatus").lean<{ _id: Types.ObjectId; clientId: Types.ObjectId; status: string; paymentStatus: string }>().exec();
    // No account yet, or a dispute: the transfer is made at release time instead.
    if (!accountId || !booking || booking.paymentStatus !== "paid" || await isDisputeOpen(booking)) {
      await postpone(payout._id, now);
      return false;
    }
    try {
      const transfer = await findOrCreateTransfer(payout, accountId, true, gateway);
      return await recordTransfer(payout, "held", {}, transfer.id);
    } catch (error) {
      await reportFailure(payout, now, "hold", error);
      return false;
    }
  });
  return done ?? false;
}

/** After the hold period: lift the hold, or transfer now if nothing was transferred earlier. */
export async function releaseRoutePayout(payoutId: string, gateway: RazorpayGateway | null, now: Date): Promise<boolean> {
  const done = await underLease(payoutId, now, async (payout) => {
    if (payout.status !== "releasable" || payout.reversalDue || !await releasableBooking(payout.bookingId)) {
      await postpone(payout._id, now);
      return false;
    }
    const accountId = await activatedAccountId(payout.artistId);
    if (!accountId) {
      await finishSetupNotice(payout, now, "/artist/earnings/payouts");
      return false;
    }
    if (!gateway) return false;
    try {
      const existing = payout.razorpayTransferId as string;
      const transferId = existing || (await findOrCreateTransfer(payout, accountId, false, gateway)).id;
      // Also covers a transfer found from an earlier attempt that is still on hold.
      const current = await gateway.fetchTransfer(transferId);
      if (current.on_hold) await gateway.releaseTransfer(transferId);
      const recorded = await recordTransfer(payout, "releasable", {
        status: "released",
        nextAttemptAt: new Date(now.valueOf() + SETTLEMENT_CHECK_MS),
      }, transferId);
      if (recorded) {
        await tellArtist(payout, "payout_released", "released", `${formatPaise(payout.amountPaise)} is on its way`,
          "Razorpay is sending it to your bank account. This usually takes about 2 working days.");
      }
      return recorded;
    } catch (error) {
      await reportFailure(payout, now, "release", error);
      return false;
    }
  });
  return done ?? false;
}

/** Pull money back after a refund or a dispute. */
export async function reverseRouteTransfer(payoutId: string, gateway: RazorpayGateway | null, now: Date): Promise<boolean> {
  if (!gateway) return false;
  const done = await underLease(payoutId, now, async (payout) => {
    if (!payout.reversalDue) return false;
    const transferId = payout.razorpayTransferId as string;
    try {
      if (transferId && !isReversed(await gateway.fetchTransfer(transferId))) await gateway.reverseTransfer(transferId);
    } catch (error) {
      // Stays due, so the next run tries again.
      logger.error({ payoutId, error: error instanceof Error ? error.message : "Unknown error" }, "Transfer reversal failed.");
      await alertAdmins({ key: `reversal:${payoutId}`, message: "A payout transfer could not be reversed.", bookingId: payout.bookingId });
      return false;
    }
    payout.reversalDue = false;
    // A reversed payout keeps the id as history; a disputed one may be transferred again later.
    if (payout.status !== "reversed") {
      payout.razorpayTransferId = "";
      payout.nextAttemptAt = null;
    }
    await payout.save();
    return true;
  });
  return done ?? false;
}

/** `transfer.processed`, `transfer.failed`, and the same facts fetched by the API. */
export async function applyTransfer(entity: RazorpayTransferEntity, { session, now }: { session: ClientSession; now: Date }): Promise<boolean> {
  const noted = (entity.notes as { payoutId?: unknown } | null)?.payoutId;
  const payout: PayoutDoc = await PayoutModel.findOne({ razorpayTransferId: entity.id }).session(session).exec()
    ?? (typeof noted === "string" && Types.ObjectId.isValid(noted)
      ? await PayoutModel.findOne({ _id: noted, razorpayTransferId: "" }).session(session).exec()
      : null);
  if (!payout) return false;
  payout.razorpayTransferId = entity.id;

  if (statusOf(entity) === "failed") {
    if (!["held", "releasable", "released"].includes(payout.status)) return false;
    payout.status = "failed";
    await payout.save({ session });
    await alertAdmins({ key: `transfer-failed:${entity.id}`, message: "A payout transfer failed at Razorpay.", bookingId: payout.bookingId, session });
    return true;
  }
  // "processed" can describe a transfer still on hold, so the hold and settlement decide.
  if (payout.status === "released" && entity.settlement_status === "settled") {
    payout.status = "paid";
    payout.paidAt = now;
    await payout.save({ session });
    await tellArtist(payout, "payout_paid", "paid", "Your payout is complete",
      `${formatPaise(payout.amountPaise)} was settled to your bank account.`, "/artist/earnings", session);
    return true;
  }
  const changed = payout.isModified();
  if (changed) await payout.save({ session });
  return changed;
}

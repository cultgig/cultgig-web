import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import { formatPaise } from "../../../../src/domain/money";
import { logger } from "../../lib/logger";
import { BookingModel, PayoutModel } from "../../models/Marketplace";
import { inTransaction } from "../bookings/lifecycle";
import { bookingsWithClientReport } from "../bookings/system";
import type { RazorpayGateway } from "../payments/gateway";
import { hasPayoutMethod } from "./methods";
import { applyTransfer, ensureHeldTransfer, finishSetupNotice, releaseRoutePayout, reverseRouteTransfer } from "./route";
import { releasableBooking, tellArtist, type PayoutDoc } from "./shared";

const BATCH = 25;
const DAY_MS = 24 * 60 * 60 * 1_000;

const due = (now: Date) => ({ $or: [{ nextAttemptAt: null }, { nextAttemptAt: trusted({ $lte: now }) }] });

const ids = async (filter: Record<string, unknown>): Promise<string[]> => {
  const rows = await PayoutModel.find(filter).sort({ nextAttemptAt: 1, _id: 1 }).limit(BATCH).select("_id").lean().exec();
  return rows.map((row) => String(row._id));
};

/** Manual mode: queue it for an admin, once the artist has told us where to pay. */
async function releaseManualPayout(payoutId: string, now: Date): Promise<boolean> {
  const payout: PayoutDoc = await PayoutModel.findById(payoutId).exec();
  if (!payout || payout.status !== "releasable") return false;
  if (!await releasableBooking(payout.bookingId)) {
    payout.nextAttemptAt = new Date(now.valueOf() + DAY_MS);
    await payout.save();
    return false;
  }
  if (!await hasPayoutMethod(payout.artistId)) {
    await finishSetupNotice(payout, now, "/settings?tab=payout");
    return false;
  }
  return inTransaction(async (session) => {
    const moved = await PayoutModel.updateOne(
      { _id: payout._id, status: "releasable" },
      { $set: { status: "pending_manual", nextAttemptAt: null } },
      { session },
    ).exec();
    if (!moved.modifiedCount) return false;
    await tellArtist(payout, "payout_released", "released", `${formatPaise(payout.amountPaise)} is being processed`,
      "Cultgig will pay it to your saved payout method and share the UTR.", "/artist/earnings", session);
    return true;
  });
}

/** A dispute opened after money was moved to a held transfer: take it back. */
async function markDisputedTransfers(): Promise<void> {
  const [disputed, reported] = await Promise.all([
    BookingModel.find({ status: "disputed" }).limit(500).distinct("_id").exec(),
    bookingsWithClientReport(),
  ]);
  const bookingIds = [...(disputed as Types.ObjectId[]), ...reported];
  if (!bookingIds.length) return;
  await PayoutModel.updateMany(
    { bookingId: trusted({ $in: bookingIds }), mode: "route", status: trusted({ $in: ["held", "releasable"] }), razorpayTransferId: trusted({ $ne: "" }) },
    { $set: { reversalDue: true } },
  ).exec();
}

/**
 * The job step after `releaseDuePayouts`. Safe to repeat. Returns how many payouts moved on.
 */
export async function processPayouts(now: Date, gateway: RazorpayGateway | null): Promise<number> {
  let changed = 0;
  let failed = 0;
  const each = async (payoutIds: string[], work: (payoutId: string) => Promise<boolean>) => {
    for (const payoutId of payoutIds) {
      try {
        if (await work(payoutId)) changed += 1;
      } catch (error) {
        failed += 1;
        logger.error({ payoutId, error: error instanceof Error ? error.message : "Unknown error" }, "Payout job item failed.");
      }
    }
  };

  await markDisputedTransfers();
  await each(await ids({ reversalDue: true }), (id) => reverseRouteTransfer(id, gateway, now));
  await each(await ids({ status: "releasable", mode: "manual", ...due(now) }), (id) => releaseManualPayout(id, now));
  await each(await ids({ status: "releasable", mode: "route", ...due(now) }), (id) => releaseRoutePayout(id, gateway, now));
  if (gateway) {
    await each(await ids({ status: "held", mode: "route", razorpayTransferId: "", ...due(now) }), (id) => ensureHeldTransfer(id, gateway, now));
    // Webhooks don't say when a transfer settles to the bank, so ask.
    await each(await ids({ status: "released", mode: "route", ...due(now) }), async (id) => {
      const payout = await PayoutModel.findByIdAndUpdate(id, { $set: { nextAttemptAt: new Date(now.valueOf() + DAY_MS / 4) } })
        .select("razorpayTransferId")
        .lean<{ razorpayTransferId: string }>()
        .exec();
      if (!payout?.razorpayTransferId) return false;
      const entity = await gateway.fetchTransfer(payout.razorpayTransferId);
      return inTransaction((session) => applyTransfer(entity, { session, now }));
    });
  }
  if (failed && !changed) throw new Error(`Payout processing failed for ${failed} payout(s).`);
  return changed;
}

import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import { formatPaise } from "../../../../src/domain/money";
import { normaliseUtr, type PayoutMethodInput } from "../../../../src/domain/payouts";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import { ArtistProfileModel, AuditLogModel, PayoutMethodModel, PayoutModel } from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { inTransaction } from "../bookings/lifecycle";
import { decryptPayoutMethod } from "./methods";
import { releasableBooking, tellArtist, type PayoutDoc } from "./shared";

/** Server side of the admin payout queue. Every caller is an admin (see the registry). */

const PAGE_SIZE = 25;

type QueueRow = { _id: Types.ObjectId; bookingId: Types.ObjectId; artistId: Types.ObjectId; amountPaise: number };

export async function listPayoutQueue(input: { status: "pending_manual" | "failed"; after?: string }) {
  const rows = await PayoutModel.find({ status: input.status, ...(input.after ? { _id: trusted({ $gt: input.after }) } : {}) })
    .sort({ _id: 1 })
    .limit(PAGE_SIZE + 1)
    .select("bookingId artistId amountPaise")
    .lean<QueueRow[]>()
    .exec();
  const page = rows.slice(0, PAGE_SIZE);
  const artistIds = page.map((row) => row.artistId);
  const [users, methods] = await Promise.all([
    UserModel.find({ _id: trusted({ $in: artistIds }) }).select("name").lean().exec(),
    PayoutMethodModel.find({ userId: trusted({ $in: artistIds }) }).select("userId masked").lean().exec(),
  ]);
  const names = new Map(users.map((user) => [String(user._id), String(user.name)]));
  const masked = new Map(methods.map((method) => [String(method.userId), String(method.masked)]));
  return {
    items: page.map((row) => ({
      payoutId: String(row._id),
      bookingId: String(row.bookingId),
      artistUserId: String(row.artistId),
      artistName: names.get(String(row.artistId)) ?? "Cultgig member",
      amountPaise: row.amountPaise,
      masked: masked.get(String(row.artistId)) ?? "",
    })),
    nextCursor: rows.length > PAGE_SIZE ? String(page.at(-1)!._id) : null,
  };
}

export async function listPayoutSetupRequests() {
  const profiles = await ArtistProfileModel.find({ payoutAccountStatus: trusted({ $in: ["created", "needs_clarification"] }) })
    .select("userId payoutAccountStatus")
    .limit(100)
    .lean<{ userId: Types.ObjectId; payoutAccountStatus: string }[]>()
    .exec();
  const users = await UserModel.find({ _id: trusted({ $in: profiles.map((profile) => profile.userId) }) }).select("name email").lean().exec();
  const byId = new Map(users.map((user) => [String(user._id), user]));
  return profiles.map((profile) => ({
    artistUserId: String(profile.userId),
    name: String(byId.get(String(profile.userId))?.name ?? ""),
    email: String(byId.get(String(profile.userId))?.email ?? ""),
    status: profile.payoutAccountStatus,
  }));
}

async function pendingPayout(payoutId: string): Promise<PayoutDoc> {
  const payout: PayoutDoc = await PayoutModel.findById(payoutId).exec();
  if (!payout) throw new DomainError("not_found", "Payout not found.");
  if (payout.status !== "pending_manual") throw new DomainError("conflict", "This payout isn't waiting to be paid.");
  if (!await releasableBooking(payout.bookingId)) {
    throw new DomainError("conflict", "A dispute or refund is open on this booking. Don't pay it yet.");
  }
  return payout;
}

/** Plaintext payout details, for the admin's screen. The audit record is written first. */
export async function revealPayoutMethod(admin: AuthenticatedUser, payoutId: string): Promise<{ method: PayoutMethodInput; amountPaise: number }> {
  const payout = await pendingPayout(payoutId);
  await AuditLogModel.create({
    actorId: new Types.ObjectId(admin.id),
    action: "payout.method.revealed",
    targetType: "payout",
    targetId: payout._id,
    meta: { artistId: String(payout.artistId) },
  });
  const method = await decryptPayoutMethod(payout.artistId);
  if (!method) throw new DomainError("not_found", "The artist has no payout method saved.");
  return { method, amountPaise: payout.amountPaise };
}

export async function markPayoutPaid(
  admin: AuthenticatedUser,
  input: { payoutId: string; utr: string },
  now = new Date(),
): Promise<{ status: "paid"; utr: string }> {
  const utr = normaliseUtr(input.utr);
  const current: PayoutDoc = await PayoutModel.findById(input.payoutId).select("status utr").lean().exec();
  // A repeated click changes nothing.
  if (current?.status === "paid" && current.utr === utr) return { status: "paid", utr };
  const pending = await pendingPayout(input.payoutId);

  await inTransaction(async (session) => {
    const moved = await PayoutModel.updateOne(
      { _id: pending._id, status: "pending_manual" },
      { $set: { status: "paid", utr, paidAt: now } },
      { session },
    ).exec();
    if (!moved.modifiedCount) throw new DomainError("conflict", "This payout isn't waiting to be paid.");
    await AuditLogModel.create([{
      actorId: new Types.ObjectId(admin.id),
      action: "payout.marked_paid",
      targetType: "payout",
      targetId: pending._id,
      meta: { utr },
    }], { session });
    const date = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }).format(now);
    await tellArtist(pending, "payout_paid", "paid", "Your payout has been sent",
      `${formatPaise(pending.amountPaise)} was paid on ${date}. UTR: ${utr}.`, "/artist/earnings", session);
  });
  return { status: "paid", utr };
}

/** After fixing whatever made a transfer fail. */
export async function retryPayout(admin: AuthenticatedUser, payoutId: string): Promise<{ status: "releasable" }> {
  const moved = await PayoutModel.updateOne(
    { _id: payoutId, status: "failed" },
    { $set: { status: "releasable", razorpayTransferId: "", nextAttemptAt: null } },
  ).exec();
  if (!moved.modifiedCount) throw new DomainError("conflict", "Only a failed payout can be retried.");
  await AuditLogModel.create({ actorId: new Types.ObjectId(admin.id), action: "payout.retried", targetType: "payout", targetId: payoutId });
  return { status: "releasable" };
}

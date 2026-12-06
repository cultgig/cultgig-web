import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { computeBookingFees } from "../../../src/domain/fees";
import { createApp } from "../app";
import { env } from "../config/env";
import { indexModels } from "../models";
import {
  ArtistProfileModel,
  AuditLogModel,
  BlockedDateModel,
  BookingModel,
  ChatAbuseQueueModel,
  DisputeModel,
  MediaAssetModel,
  MessageModel,
  MessageOriginalModel,
  NotificationModel,
  PaymentModel,
  PayoutModel,
  RefundModel,
  ReportModel,
} from "../models/Marketplace";
import { UserModel } from "../models/User";
import { releaseDuePayouts } from "../modules/bookings/system";
import { cancelBooking as cancelBookingAction, previewCancellation } from "../modules/bookings/cancel";
import { runDueJobs } from "../modules/jobs";
import { setNotificationEmailAutoDispatchForTests } from "../modules/notifications";
import type { RazorpayGateway, RazorpayRefundEntity } from "../modules/payments/gateway";
import { applyRefund } from "../modules/payments/settle";
import { processPayouts } from "../modules/payouts/release";
import { actionRegistry } from "../rpc/registry";
import { asActor, HOUR, seedBooking, seedConversation, seedPair, type Pair } from "./bookingFixtures";
import { clearCollections, createFakeAuthSession, seedUser } from "./helpers";

const DAY = 24 * HOUR;
const fees = computeBookingFees(200_000);

const refunds: { paymentId: string; amountPaise: number; idempotencyKey: string }[] = [];
const unused = async (): Promise<never> => { throw new Error("Not used here."); };
const gateway: RazorpayGateway = {
  keyId: "rzp_test_cultgig",
  keySecret: "secret",
  createOrder: unused,
  findOrdersByReceipt: unused,
  fetchOrderPayments: unused,
  fetchRefund: unused,
  createTransfer: unused,
  fetchPaymentTransfers: unused,
  fetchTransfer: unused,
  releaseTransfer: unused,
  reverseTransfer: unused,
  async createRefund(input) {
    refunds.push(input);
    return { id: `rfnd_${refunds.length}`, payment_id: input.paymentId, amount: input.amountPaise, status: "pending", notes: input.notes };
  },
};

const fakeAuth = createFakeAuthSession();
const app = createApp({
  authDependencies: fakeAuth.authDependencies,
  paymentGateway: gateway,
  mediaDependencies: {
    sign: () => "signature",
    getResource: unused,
    destroy: async () => undefined,
    usage: async () => ({ storage: { usage: 1_000, limit: 10_000, used_percent: 10 }, plan: "Free" }),
  },
});
let replicaSet: MongoMemoryReplSet;
let admin: { _id: unknown; clerkUserId: string };

const rpc = (clerkUserId: string, action: string, input: unknown = {}) =>
  request(app).post("/api/rpc").set(fakeAuth.authenticate(clerkUserId)).send({ action, input });

const asArtist = (pair: Pair) => pair.artist.clerkUserId;
const asClient = (pair: Pair) => pair.client.clerkUserId;

/** A booking the client has paid for, with its date booked and payout held. */
async function paidBooking(
  options: { status?: "confirmed" | "in_progress" | "completion_pending" | "completed"; startsIn?: number; pair?: Pair } = {},
) {
  const { status = "confirmed", startsIn = status === "confirmed" ? 10 * DAY : -DAY } = options;
  const pair = options.pair ?? await seedPair();
  const startsAt = new Date(Date.now() + startsIn);
  const booking = await seedBooking(pair, status, startsAt, {
    paymentStatus: "paid",
    ...(status === "completed" ? { completedAt: new Date(startsAt.valueOf() + HOUR) } : {}),
  });
  await seedConversation(pair, booking._id, true);
  await BlockedDateModel.create({ artistId: pair.profile._id, date: booking.eventDate, reason: "booking", bookingId: booking._id });
  const razorpayPaymentId = `pay_${String(booking._id)}`;
  await PaymentModel.create({
    bookingId: booking._id,
    razorpayOrderId: `order_${String(booking._id)}`,
    razorpayPaymentId,
    amountPaise: fees.clientTotalPaise,
    capturedPaise: fees.clientTotalPaise,
    status: "paid",
  });
  await PayoutModel.create({ bookingId: booking._id, artistId: pair.artist._id, amountPaise: fees.artistPayoutPaise, mode: "manual", status: "held" });
  return { pair, booking, id: String(booking._id), razorpayPaymentId };
}

const bookingNow = async (id: string) => (await BookingModel.findById(id).lean<any>().exec())!; // any: untyped model
const payoutOf = async (id: string) => (await PayoutModel.findOne({ bookingId: id }).lean<any>().exec())!; // any: untyped model

/** Razorpay reports the refund done, as the webhook would. */
async function refundProcessed(bookingId: string) {
  const record = (await RefundModel.findOne({ bookingId }).lean<any>().exec())!; // any: untyped model
  const entity: RazorpayRefundEntity = { id: record.razorpayRefundId, payment_id: record.razorpayPaymentId, amount: record.amountPaise, status: "processed", notes: [] };
  const session = await mongoose.startSession();
  await session.withTransaction(() => applyRefund(entity, { session, now: new Date(), eventId: "test" }));
  await session.endSession();
}

const cancel = (clerkUserId: string, bookingId: string) =>
  rpc(clerkUserId, "cancelBooking", { bookingId, reason: "Plans have changed" });

const dispute = (clerkUserId: string, bookingId: string, extra: Record<string, unknown> = {}) =>
  rpc(clerkUserId, "openDispute", { bookingId, reason: "Set was cut short", details: "Played 20 of 90 minutes.", ...extra });

const audits = (action: string) => AuditLogModel.countDocuments({ action, actorId: admin._id });

describe("cancellation, disputes and the staff area", () => {
  const previous = { admins: env.ADMIN_USER_IDS, mode: env.PAYOUT_MODE };

  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-cancellation-tests" });
    await Promise.all(indexModels.map((model) => model.init()));
    setNotificationEmailAutoDispatchForTests(true);
  }, 120_000);
  beforeEach(async () => {
    await clearCollections();
    refunds.length = 0;
    admin = await seedUser({ clerkUserId: "staff-1", email: "staff@example.test", name: "Asha Staff", roles: ["client"] });
    env.ADMIN_USER_IDS = [admin.clerkUserId];
    env.PAYOUT_MODE = "manual";
  });
  afterAll(async () => {
    Object.assign(env, { ADMIN_USER_IDS: previous.admins, PAYOUT_MODE: previous.mode });
    setNotificationEmailAutoDispatchForTests(false);
    await mongoose.disconnect();
    await replicaSet.stop();
  });

  describe("refund table", () => {
    it.each([
      { name: "client, 7 days or more", by: "client", startsIn: 8 * DAY, refund: 200_000, strike: false },
      { name: "client, 2 days or more but under 7 days", by: "client", startsIn: 4 * DAY, refund: 100_000, strike: false },
      { name: "client, under 2 days", by: "client", startsIn: DAY, refund: 0, strike: false },
      { name: "artist, any time", by: "artist", startsIn: DAY, refund: 210_000, strike: true },
    ])("$name", async ({ by, startsIn, refund, strike }) => {
      const { pair, id, booking, razorpayPaymentId } = await paidBooking({ startsIn });
      const response = await cancel(by === "artist" ? asArtist(pair) : asClient(pair), id);

      expect(response.body.data).toEqual({ status: "cancelled", refundPaise: refund, strike, profilePaused: false });
      expect(refunds.map(({ paymentId, amountPaise }) => ({ paymentId, amountPaise }))).toEqual(
        refund ? [{ paymentId: razorpayPaymentId, amountPaise: refund }] : [],
      );
      expect(await RefundModel.countDocuments({ bookingId: booking._id, amountPaise: refund })).toBe(refund ? 1 : 0);
      expect((await payoutOf(id)).status).toBe("reversed");
      expect(await BlockedDateModel.countDocuments({ bookingId: booking._id })).toBe(0);
      expect(await MessageModel.countDocuments({ system: true, body: /Booking cancelled/ })).toBe(1);
      expect(await NotificationModel.countDocuments({ dedupeKey: `booking:${id}:cancelled` })).toBe(2);
      expect((await UserModel.findById(pair.artist._id).lean<any>().exec())!.strikes).toBe(strike ? 1 : 0); // any: untyped model

      if (refund) {
        expect((await bookingNow(id)).paymentStatus).toBe("refund_pending");
        await refundProcessed(id);
        expect((await bookingNow(id)).paymentStatus).toBe("refunded");
        // A planned part refund needs nobody's review.
        expect(await AuditLogModel.countDocuments({ action: "payment.alert" })).toBe(0);
      } else {
        expect((await bookingNow(id)).paymentStatus).toBe("paid");
      }
    });

    it.each([
      ["exactly 7 days", 7 * DAY, 200_000, "full", false],
      ["just inside 7 days", 7 * DAY - 1, 100_000, "half", true],
      ["exactly 2 days", 2 * DAY, 100_000, "half", true],
      ["just inside 2 days", 2 * DAY - 1, 0, "none", true],
    ] as const)("previews the same refund the cancellation engine applies %s", async (_label, timeLeft, expected, band, requiresTypedConfirmation) => {
      const now = new Date("2030-01-01T00:00:00.000Z");
      const { pair, id } = await paidBooking({ startsIn: timeLeft });
      await BookingModel.updateOne({ _id: id }, { $set: { eventStartsAt: new Date(now.valueOf() + timeLeft) } });
      const client = asActor(pair.client, "client");

      const preview = await previewCancellation(client, id, now);
      const cancelled = await cancelBookingAction(client, id, "Plans have changed", { gateway, now });
      expect(preview).toMatchObject({ refundPaise: expected, band, requiresTypedConfirmation, paymentCollected: true, needsManualReview: false });
      expect(cancelled.refundPaise).toBe(preview.refundPaise);
    });
  });

  it("cancels once: repeated and simultaneous calls return the same result", async () => {
    const { pair, id } = await paidBooking();
    const [first, second] = await Promise.all([cancel(asArtist(pair), id), cancel(asArtist(pair), id)]);
    const third = await cancel(asClient(pair), id);

    expect(second.body.data).toEqual(first.body.data);
    expect(third.body.data).toEqual(first.body.data);
    expect(refunds).toHaveLength(1);
    expect(await RefundModel.countDocuments()).toBe(1);
    expect(await MessageModel.countDocuments({ body: /Booking cancelled/ })).toBe(1);
    expect((await UserModel.findById(pair.artist._id).lean<any>().exec())!.strikes).toBe(1); // any: untyped model
  });

  it("pauses the profile on the third strike within 90 days", async () => {
    const pair = await seedPair();
    // Too old to count.
    await seedBooking(pair, "cancelled", new Date(Date.now() - 100 * DAY), {
      cancellation: { refundPaise: 0, strike: true, profilePaused: false, at: new Date(Date.now() - 100 * DAY) },
    });
    const results = [];
    for (const startsIn of [10 * DAY, 11 * DAY, 12 * DAY]) {
      const { id } = await paidBooking({ pair, startsIn });
      results.push((await cancel(asArtist(pair), id)).body.data.profilePaused);
    }

    expect(results).toEqual([false, false, true]);
    expect(await ArtistProfileModel.findById(pair.profile._id).lean()).toMatchObject({ status: "paused", staffHold: true });
    expect(await ReportModel.countDocuments({ reason: "cancellation_strikes", status: "open", targetId: pair.profile._id })).toBe(1);
    expect((await rpc(asArtist(pair), "publishProfile")).body.error.message).not.toBe("");
    expect((await ArtistProfileModel.findById(pair.profile._id).lean<any>().exec())!.status).toBe("paused"); // any: untyped model
  });

  it("refuses cancellation once the event has started, and strangers altogether", async () => {
    const started = await paidBooking({ startsIn: -HOUR });
    const working = await paidBooking({ status: "in_progress" });
    const open = await paidBooking();
    const other = await seedPair();

    expect((await cancel(asArtist(started.pair), started.id)).status).toBe(409);
    expect((await cancel(asClient(working.pair), working.id)).status).toBe(409);
    expect((await cancel(asClient(other), open.id)).status).toBe(403);
    expect(refunds).toEqual([]);
  });

  it("still cancels when the payment was already part-refunded, and asks staff to finish", async () => {
    const { pair, id, booking, razorpayPaymentId } = await paidBooking();
    const payment = (await PaymentModel.findOne({ bookingId: booking._id }))!;
    await RefundModel.create({ bookingId: booking._id, paymentId: payment._id, razorpayPaymentId, amountPaise: 10_000, reason: "Dashboard", status: "processed" });

    expect((await cancel(asClient(pair), id)).body.data).toMatchObject({ status: "cancelled", refundPaise: 0 });
    expect(refunds).toEqual([]);
    expect(await AuditLogModel.countDocuments({ action: "payment.alert" })).toBe(1);
  });

  it("queues a Route transfer to come back when cancelled", async () => {
    const { pair, id } = await paidBooking();
    await PayoutModel.updateOne({ bookingId: id }, { $set: { mode: "route", razorpayTransferId: "trf_1" } });
    await cancel(asClient(pair), id);

    expect(await payoutOf(id)).toMatchObject({ status: "reversed", reversalDue: true });
  });

  it("freezes the payout while a dispute is open", async () => {
    const { pair, id } = await paidBooking({ status: "completed", startsIn: -3 * DAY });
    await PayoutModel.updateOne({ bookingId: id }, { $set: { status: "pending_manual" } });

    expect((await dispute(asClient(pair), id)).body.data).toEqual({ status: "disputed" });
    expect((await dispute(asClient(pair), id)).status).toBe(200);
    expect((await bookingNow(id)).status).toBe("disputed");
    expect((await payoutOf(id)).status).toBe("releasable");

    await releaseDuePayouts(new Date(Date.now() + 30 * DAY));
    await processPayouts(new Date(Date.now() + 30 * DAY), null);
    expect((await payoutOf(id)).status).toBe("releasable");
    expect((await rpc(admin.clerkUserId, "markPayoutPaid", { payoutId: String((await payoutOf(id))._id), utr: "412345678901" })).status).toBe(409);
  });

  it("opens disputes only while work is under way or within 7 days, with the sender's own evidence", async () => {
    const upcoming = await paidBooking();
    const old = await paidBooking({ status: "completed", startsIn: -8 * DAY });
    const live = await paidBooking({ status: "in_progress" });
    const asset = (ownerId: unknown, publicId: string) => MediaAssetModel.create({
      ownerId, publicId, purpose: "disputeEvidence", contextId: live.id, resourceType: "image",
      bytes: 10, mime: "image/jpeg", status: "linked", url: `https://res.cloudinary.com/demo/${publicId}.jpg`,
    });
    await asset(live.pair.client._id, "mine");
    await asset(live.pair.artist._id, "theirs");

    expect((await dispute(asClient(upcoming.pair), upcoming.id)).status).toBe(409);
    expect((await dispute(asClient(old.pair), old.id)).status).toBe(409);
    expect((await dispute(asClient(live.pair), live.id, { evidenceIds: ["theirs"] })).status).toBe(400);
    expect((await dispute(asClient(live.pair), live.id, { evidenceIds: ["a", "b", "c", "d", "e", "f"] })).status).toBe(400);
    expect((await dispute(asClient(live.pair), live.id, { evidenceIds: ["mine"] })).status).toBe(200);
    expect((await rpc(asArtist(live.pair), "respondToDispute", { bookingId: live.id, details: "We played the full set.", evidenceIds: ["theirs"] })).status).toBe(200);
    expect((await DisputeModel.findOne({ bookingId: live.id }).lean<any>().exec())!.statements).toHaveLength(2); // any: untyped model
  });

  it.each([
    { input: { outcome: "release" }, booking: "completed", payment: "paid", payout: { status: "releasable", amountPaise: 180_000 }, refunded: [] },
    { input: { outcome: "refund" }, booking: "cancelled", payment: "refund_pending", payout: { status: "reversed", amountPaise: 180_000 }, refunded: [210_000] },
    { input: { outcome: "split", refundPaise: 110_000, artistPaise: 90_000 }, booking: "completed", payment: "paid", payout: { status: "releasable", amountPaise: 90_000 }, refunded: [110_000] },
  ])("carries out a staff decision to $input.outcome", async ({ input, booking, payment, payout, refunded }) => {
    const { pair, id } = await paidBooking({ status: "completion_pending" });
    await dispute(asClient(pair), id);
    const decide = () => rpc(admin.clerkUserId, "adminDecideDispute", { bookingId: id, note: "Checked both sides.", ...input });

    expect((await decide()).status).toBe(200);
    expect((await decide()).status).toBe(200);
    expect(await bookingNow(id)).toMatchObject({ status: booking, paymentStatus: payment });
    expect(await payoutOf(id)).toMatchObject(payout);
    expect(refunds.map((refund) => refund.amountPaise)).toEqual(refunded);
    expect(await audits("dispute.decided")).toBe(1);
    expect(await NotificationModel.countDocuments({ dedupeKey: `booking:${id}:dispute-decided` })).toBe(2);

    if (payout.status === "releasable") {
      // The usual payout job takes it from here (no method saved, so it waits).
      await processPayouts(new Date(), null);
      expect(await NotificationModel.countDocuments({ title: /Finish payout set-up/ })).toBe(1);
    }
  });

  it("won't split or silently refund money the artist already has", async () => {
    const { pair, id } = await paidBooking({ status: "completed", startsIn: -3 * DAY });
    await PayoutModel.updateOne({ bookingId: id }, { $set: { status: "paid", utr: "412345678901" } });
    await dispute(asClient(pair), id);
    const decide = (input: Record<string, unknown>) => rpc(admin.clerkUserId, "adminDecideDispute", { bookingId: id, note: "", ...input });

    expect((await decide({ outcome: "split", refundPaise: 100_000, artistPaise: 90_000 })).status).toBe(409);
    expect((await decide({ outcome: "refund" })).status).toBe(409);
    expect(refunds).toEqual([]);
    expect((await decide({ outcome: "refund", acceptLoss: true })).status).toBe(200);
    expect((await payoutOf(id)).status).toBe("paid");
  });

  const ID = "0123456789abcdef01234567";
  const ADMIN_INPUTS: Record<string, unknown> = {
    getEmailQuota: {},
    listPayoutQueue: {},
    revealPayoutMethod: { payoutId: ID },
    markPayoutPaid: { payoutId: ID, utr: "412345678901" },
    retryPayout: { payoutId: ID },
    listPayoutSetupRequests: {},
    setLinkedAccount: { artistUserId: ID, status: "created" },
    adminListDisputes: {},
    adminGetDispute: { bookingId: ID },
    adminDecideDispute: { outcome: "release", bookingId: ID, note: "" },
    adminListReports: { queue: "reports" },
    adminResolveReport: { reportId: ID },
    adminDecideReview: { reportId: ID, hide: true },
    adminReviewTattooProfile: { reportId: ID, approve: true },
    adminListChatFlags: {},
    adminGetChatFlag: { flagId: ID },
    adminResolveChatFlag: { flagId: ID },
    adminListHeldArtists: {},
    adminSetArtistHold: { artistUserId: ID, action: "restore" },
    adminGetQuota: {},
    adminListSupportTickets: {},
    adminSetSupportTicketStatus: { ticketId: "0".repeat(24), status: "resolved" },
  };

  it("refuses every admin action to everyone else", async () => {
    const adminOnly = Object.values(actionRegistry)
      .filter((action) => action.roles.length === 1 && action.roles[0] === "admin")
      .map((action) => action.name);
    // A new admin action must be added to this list.
    expect(Object.keys(ADMIN_INPUTS).sort()).toEqual(adminOnly.sort());
    const pair = await seedPair();

    for (const [action, input] of Object.entries(ADMIN_INPUTS)) {
      for (const user of [asArtist(pair), asClient(pair)]) {
        expect((await rpc(user, action, input)).status, `${action} as ${user}`).toBe(403);
      }
      expect((await request(app).post("/api/rpc").send({ action, input })).status, `${action} signed out`).toBe(401);
    }
    expect(await AuditLogModel.countDocuments()).toBe(0);
  });

  it("shows staff both sides and the original chat text, and records every action", async () => {
    const { pair, booking, id } = await paidBooking({ status: "in_progress" });
    const conversation = (await mongoose.connection.collection("conversations").findOne({ "context.refId": booking._id }))!;
    const message = await MessageModel.create({ conversationId: conversation._id, senderId: pair.artist._id, kind: "user", body: "Call me on [hidden]" });
    await MessageOriginalModel.create({ messageId: message._id, body: "Call me on 98765 43210" });
    await dispute(asClient(pair), id);
    const staff = (action: string, input: unknown = {}) => rpc(admin.clerkUserId, action, input);

    expect((await staff("adminListDisputes")).body.data.items).toMatchObject([{ bookingId: id, reason: "Set was cut short" }]);
    const seen = (await staff("adminGetDispute", { bookingId: id })).body.data;
    expect(seen.statements).toMatchObject([{ role: "client", details: "Played 20 of 90 minutes." }]);
    expect(seen.chat).toContainEqual(expect.objectContaining({ original: "Call me on 98765 43210" }));
    expect(seen.money).toMatchObject({ refundablePaise: 210_000, artistPayoutPaise: 180_000 });
    expect(await audits("dispute.viewed")).toBe(1);

    const flag = await ChatAbuseQueueModel.create({ conversationId: conversation._id, userId: pair.artist._id, strikeCount: 4, cooldownUntil: new Date() });
    expect((await staff("adminListChatFlags")).body.data.items).toHaveLength(1);
    expect((await staff("adminGetChatFlag", { flagId: String(flag._id) })).body.data).toHaveLength(1);
    expect((await staff("adminResolveChatFlag", { flagId: String(flag._id) })).status).toBe(200);

    const tattoo = await ReportModel.create({ reporterId: pair.artist._id, targetType: "artist_profile", targetId: pair.profile._id, reason: "tattoo_hygiene_review" });
    const abuse = await ReportModel.create({ reporterId: pair.client._id, targetType: "user", targetId: pair.artist._id, reason: "spam" });
    expect((await staff("adminListReports", { queue: "tattoo" })).body.data.items).toHaveLength(1);
    expect((await staff("adminListReports", { queue: "reports" })).body.data.items).toHaveLength(1);
    expect((await staff("adminResolveReport", { reportId: String(abuse._id) })).status).toBe(200);
    expect((await staff("adminReviewTattooProfile", { reportId: String(tattoo._id), approve: false })).status).toBe(200);
    expect((await staff("adminListHeldArtists")).body.data.items).toMatchObject([{ status: "paused", staffHold: true }]);
    expect((await staff("adminSetArtistHold", { artistUserId: String(pair.artist._id), action: "suspend" })).status).toBe(200);
    expect((await staff("adminSetArtistHold", { artistUserId: String(pair.artist._id), action: "restore" })).status).toBe(200);
    expect(await ArtistProfileModel.findById(pair.profile._id).lean()).toMatchObject({ status: "paused", staffHold: false });

    for (const action of ["chat.flag.viewed", "chat.flag.reviewed", "report.resolved", "tattoo.reviewed", "artist.suspend", "artist.restore"]) {
      expect(await audits(action), action).toBe(1);
    }
  });

  it("reports quotas and the last job run", async () => {
    await runDueJobs(new Date(), { payments: null, media: { sign: () => "", getResource: unused, destroy: async () => undefined } });
    const quota = (await rpc(admin.clerkUserId, "adminGetQuota")).body.data;

    expect(quota.email).toMatchObject({ count: expect.any(Number), limit: expect.any(Number) });
    expect(quota.database.dataBytes).toBeGreaterThan(0);
    expect(quota.media).toEqual([{ name: "storage", used: 1_000, limit: 10_000, usedPercent: 10 }]);
    expect(quota.lastJobRun.summary).toHaveProperty("payoutsProcessed");
  });
});

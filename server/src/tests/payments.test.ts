import { createHmac } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { env } from "../config/env";
import { indexModels } from "../models";
import {
  AuditLogModel,
  BlockedDateModel,
  BookingModel,
  ConversationModel,
  EmailDeliveryModel,
  EmailLogModel,
  MessageModel,
  NotificationModel,
  PaymentModel,
  PayoutModel,
  RefundModel,
  WebhookEventModel,
} from "../models/Marketplace";
import { runDueJobs } from "../modules/jobs";
import { istDateOnly } from "../../../src/domain/availability";
import { LEGAL_VERSIONS } from "../../../src/domain/legalVersions.js";
import { EMAIL_DAILY_LIMIT, processPendingNotificationEmails, setNotificationEmailAutoDispatchForTests, setNotificationEmailSenderForTests } from "../modules/notifications";
import { RazorpayError, type RazorpayGateway, type RazorpayPaymentEntity } from "../modules/payments/gateway";
import { reconcilePayments } from "../modules/payments/reconcile";
import { HOUR, seedBooking, seedConversation, seedPair, type Pair } from "./bookingFixtures";
import { clearCollections, createFakeAuthSession, seedUser } from "./helpers";

const WEBHOOK_SECRET = "test-webhook-secret";
const KEY_SECRET = "test-key-secret";
const TOTAL = 210_000;

/** Stands in for Razorpay: remembers what it was asked and answers from what a test sets up. */
function fakeRazorpay() {
  let orders = 0;
  const state = {
    orderRequests: [] as { amountPaise: number; receipt: string; notes: Record<string, string> }[],
    refundRequests: [] as { paymentId: string; amountPaise: number; idempotencyKey: string; notes: Record<string, string> }[],
    paymentsByOrder: new Map<string, RazorpayPaymentEntity[]>(),
    orderError: null as RazorpayError | null,
    refundError: null as Error | null,
  };
  const gateway: RazorpayGateway = {
    keyId: "rzp_test_cultgig",
    keySecret: KEY_SECRET,
    async createOrder(input) {
      state.orderRequests.push(input);
      if (state.orderError) throw state.orderError;
      return { id: `order_${++orders}`, amount: input.amountPaise, currency: "INR", receipt: input.receipt, status: "created" };
    },
    async findOrdersByReceipt(receipt) {
      return [{ id: "order_earlier", amount: TOTAL, currency: "INR", receipt, status: "created" }];
    },
    async fetchOrderPayments(orderId) {
      return state.paymentsByOrder.get(orderId) ?? [];
    },
    async createRefund(input) {
      state.refundRequests.push(input);
      if (state.refundError) throw state.refundError;
      return { id: `rfnd_${state.refundRequests.length}`, payment_id: input.paymentId, amount: input.amountPaise, status: "pending", notes: input.notes };
    },
    async fetchRefund(refundId) {
      const sent = state.refundRequests[0]!;
      return { id: refundId, payment_id: sent.paymentId, amount: sent.amountPaise, status: "processed", notes: sent.notes };
    },
    // Payout transfers are covered in payouts.test.ts.
    async createTransfer(input) {
      return { id: "trf_1", amount: input.amountPaise, status: "processed", notes: input.notes };
    },
    async fetchPaymentTransfers() {
      return [];
    },
    async fetchTransfer(transferId) {
      return { id: transferId, amount: 0, status: "processed", notes: {} };
    },
    async releaseTransfer(transferId) {
      return { id: transferId, amount: 0, status: "processed", notes: {} };
    },
    async reverseTransfer() {},
  };
  return { gateway, state };
}

const fakeAuth = createFakeAuthSession();
const razorpay = fakeRazorpay();
const app = createApp({
  authDependencies: fakeAuth.authDependencies,
  paymentGateway: razorpay.gateway,
  razorpayWebhookSecret: WEBHOOK_SECRET,
});
let replicaSet: MongoMemoryReplSet;

const rpc = (headers: Record<string, string>, input: unknown) =>
  request(app).post("/api/rpc").set(headers).send({ action: "createPaymentOrder", input });

function deliver(eventId: string, event: string, payload: Record<string, unknown>, secret = WEBHOOK_SECRET) {
  const body = JSON.stringify({ entity: "event", event, payload, created_at: Math.floor(Date.now() / 1_000) });
  return request(app)
    .post("/webhooks/razorpay")
    .set("Content-Type", "application/json")
    .set("x-razorpay-signature", createHmac("sha256", secret).update(body).digest("hex"))
    .set("x-razorpay-event-id", eventId)
    .send(body);
}

function payment(orderId: string, extra: Partial<RazorpayPaymentEntity> = {}): RazorpayPaymentEntity {
  return {
    id: "pay_1",
    order_id: orderId,
    amount: TOTAL,
    currency: "INR",
    status: "captured",
    amount_refunded: 0,
    created_at: Math.floor(Date.now() / 1_000),
    ...extra,
  };
}

const captured = (eventId: string, entity: RazorpayPaymentEntity) =>
  deliver(eventId, "payment.captured", { payment: { entity } });

/** A booking waiting for money, with its date held and a locked conversation. */
async function awaitingBooking(extra: Record<string, unknown> = {}) {
  const pair = await seedPair();
  const startsAt = new Date(Date.now() + 240 * HOUR);
  const booking = await seedBooking(pair, "awaiting_payment", startsAt, {
    awaitingPaymentUntil: new Date(Date.now() + 24 * HOUR),
    ...extra,
  });
  await seedConversation(pair, booking._id);
  await BlockedDateModel.create({ artistId: pair.profile._id, date: booking.eventDate, reason: "hold", bookingId: booking._id });
  return { pair, booking, id: String(booking._id) };
}

const clientAuth = (pair: Pair) => fakeAuth.authenticate(pair.client.clerkUserId);

async function orderedBooking(extra: Record<string, unknown> = {}) {
  const seeded = await awaitingBooking(extra);
  const response = await rpc(clientAuth(seeded.pair), { bookingId: seeded.id });
  expect(response.status).toBe(200);
  return { ...seeded, orderId: response.body.data.orderId as string };
}

const reload = async (id: unknown) => (await BookingModel.findById(id).lean<any>().exec())!; // any: untyped model
const paymentFor = async (orderId: string) => (await PaymentModel.findOne({ razorpayOrderId: orderId }).lean<any>().exec())!; // any: untyped model
const confirmations = (id: string) => NotificationModel.countDocuments({ dedupeKey: `booking:${id}:confirmed` });

describe("payments", () => {
  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-payment-tests" });
    await Promise.all(indexModels.map((model) => model.init()));
    setNotificationEmailAutoDispatchForTests(true);
  }, 120_000);
  beforeEach(async () => {
    await clearCollections();
    razorpay.state.orderRequests.length = 0;
    razorpay.state.refundRequests.length = 0;
    razorpay.state.paymentsByOrder.clear();
    razorpay.state.orderError = null;
    razorpay.state.refundError = null;
  });
  afterAll(async () => {
    setNotificationEmailAutoDispatchForTests(false);
    await mongoose.disconnect();
    await replicaSet.stop();
  });

  describe("createPaymentOrder", () => {
    it("charges the stored client total and returns only what checkout needs", async () => {
      const { pair, id, booking } = await awaitingBooking();
      const response = await rpc(clientAuth(pair), { bookingId: id });

      expect(response.status).toBe(200);
      expect(response.body.data).toEqual({ orderId: expect.any(String), amountPaise: TOTAL, currency: "INR", keyId: "rzp_test_cultgig" });
      expect(razorpay.state.orderRequests).toEqual([{ amountPaise: TOTAL, receipt: id, notes: { bookingId: id } }]);
      expect(await paymentFor(response.body.data.orderId)).toMatchObject({
        amountPaise: TOTAL,
        status: "pending",
        termsVersion: LEGAL_VERSIONS.terms,
        refundPolicyVersion: LEGAL_VERSIONS.refunds,
        consentAcceptedAt: expect.any(Date),
      });
      expect((await reload(booking._id)).paymentStatus).toBe("pending");
    });

    it("reuses the open order, including after a failed attempt", async () => {
      const { pair, id, orderId } = await orderedBooking();
      await deliver("evt_failed", "payment.failed", { payment: { entity: payment(orderId, { status: "failed" }) } });
      const again = await rpc(clientAuth(pair), { bookingId: id });

      expect(again.body.data.orderId).toBe(orderId);
      expect(razorpay.state.orderRequests).toHaveLength(1);
      expect(await PaymentModel.countDocuments()).toBe(1);
      expect((await paymentFor(orderId)).status).toBe("pending");
    });

    it("never creates two orders for simultaneous calls", async () => {
      const { pair, id } = await awaitingBooking();
      const headers = clientAuth(pair);
      const responses = await Promise.all([rpc(headers, { bookingId: id }), rpc(headers, { bookingId: id })]);

      expect(responses.map((response) => response.status).sort()).toContain(200);
      expect(razorpay.state.orderRequests).toHaveLength(1);
      expect(await PaymentModel.countDocuments()).toBe(1);
    });

    it("recovers an order Razorpay already holds for the receipt", async () => {
      const { pair, id } = await awaitingBooking();
      razorpay.state.orderError = new RazorpayError(400, "Duplicate request. This request has already been processed.");
      const response = await rpc(clientAuth(pair), { bookingId: id });

      expect(response.body.data.orderId).toBe("order_earlier");
    });

    it("refuses anyone but the booking's client with 403", async () => {
      const { pair, id } = await awaitingBooking();
      const stranger = await seedUser({ clerkUserId: "stranger", email: "s@example.test", roles: ["client"] });
      expect((await rpc(fakeAuth.authenticate(stranger.clerkUserId), { bookingId: id })).status).toBe(403);
      expect((await rpc(fakeAuth.authenticate(pair.artist.clerkUserId), { bookingId: id })).status).toBe(403);
      expect(razorpay.state.orderRequests).toHaveLength(0);
    });

    it.each(["confirmed", "cancelled", "completed"] as const)("refuses a %s booking with 409", async (status) => {
      const { pair, booking, id } = await awaitingBooking();
      await BookingModel.updateOne({ _id: booking._id }, { $set: { status } });
      expect((await rpc(clientAuth(pair), { bookingId: id })).status).toBe(409);
    });

    it("refuses an expired payment window with 409", async () => {
      const { pair, id } = await awaitingBooking({ awaitingPaymentUntil: new Date(Date.now() - 1_000) });
      expect((await rpc(clientAuth(pair), { bookingId: id })).status).toBe(409);
    });

    it("rejects an amount sent by the browser", async () => {
      const { pair, id } = await awaitingBooking();
      for (const extra of [{ amount: 100 }, { amountPaise: 100 }]) {
        const response = await rpc(clientAuth(pair), { bookingId: id, ...extra });
        expect(response.status).toBe(400);
      }
      expect(razorpay.state.orderRequests).toHaveLength(0);
    });

    it("blocks payment and alerts when the stored fees don't add up", async () => {
      const { pair, booking, id } = await awaitingBooking();
      await BookingModel.updateOne({ _id: booking._id }, { $set: { "feeSnapshot.clientTotalPaise": 100 } });
      const admin = await seedUser({ clerkUserId: "admin-1", email: "admin@example.test", roles: ["client"] });
      env.ADMIN_USER_IDS.push(admin.clerkUserId);
      try {
        expect((await rpc(clientAuth(pair), { bookingId: id })).status).toBe(409);
      } finally {
        env.ADMIN_USER_IDS.pop();
      }
      expect(await AuditLogModel.countDocuments({ action: "payment.alert" })).toBe(1);
      expect(await NotificationModel.countDocuments({ userId: admin._id })).toBe(1);
      expect(razorpay.state.orderRequests).toHaveLength(0);
    });

    it("won't take money with live keys unless payments are switched on", async () => {
      const { pair, id } = await awaitingBooking();
      const live = createApp({
        authDependencies: fakeAuth.authDependencies,
        paymentGateway: { ...razorpay.gateway, keyId: "rzp_live_cultgig" },
      });
      const response = await request(live).post("/api/rpc").set(clientAuth(pair))
        .send({ action: "createPaymentOrder", input: { bookingId: id } });
      expect(response.status).toBe(503);
      expect(razorpay.state.orderRequests).toHaveLength(0);
    });
  });

  describe("webhook", () => {
    it("confirms the booking: hold, payout, contacts, messages and notices", async () => {
      const { pair, booking, id, orderId } = await orderedBooking();
      expect((await captured("evt_1", payment(orderId))).status).toBe(200);

      const saved = await reload(booking._id);
      expect(saved).toMatchObject({ status: "confirmed", paymentStatus: "paid" });
      expect(saved.statusHistory.at(-1)).toMatchObject({ status: "confirmed", actorRole: "system" });
      expect(await paymentFor(orderId)).toMatchObject({ status: "paid", razorpayPaymentId: "pay_1" });
      expect(await BlockedDateModel.find({ bookingId: booking._id }).lean()).toMatchObject([{ reason: "booking" }]);
      expect(await PayoutModel.findOne({ bookingId: booking._id }).lean()).toMatchObject({
        status: "held",
        amountPaise: 180_000,
        releaseAfter: null,
        artistId: pair.artist._id,
      });
      expect((await ConversationModel.findOne().lean<any>())?.contactsUnlocked).toBe(true); // any: untyped model
      expect(await MessageModel.countDocuments({ system: true })).toBe(1);
      expect(await confirmations(id)).toBe(2);
    });

    it("makes exactly one transition for duplicate and overlapping deliveries", async () => {
      const { booking, id, orderId } = await orderedBooking();
      const entity = payment(orderId);
      const responses = await Promise.all([
        captured("evt_1", entity),
        captured("evt_1", entity),
        deliver("evt_2", "order.paid", { payment: { entity }, order: { entity: { id: orderId } } }),
      ]);
      await captured("evt_1", entity);

      expect(responses.every((response) => response.status === 200)).toBe(true);
      const saved = await reload(booking._id);
      expect(saved.statusHistory.filter((entry: { status: string }) => entry.status === "confirmed")).toHaveLength(1);
      expect(await PayoutModel.countDocuments()).toBe(1);
      expect(await MessageModel.countDocuments({ system: true })).toBe(1);
      expect(await confirmations(id)).toBe(2);
      expect(await WebhookEventModel.countDocuments({ eventId: "evt_1" })).toBe(1);
    });

    it("rejects a bad signature with 400 and stores nothing", async () => {
      const { booking, orderId } = await orderedBooking();
      const response = await deliver("evt_1", "payment.captured", { payment: { entity: payment(orderId) } }, "wrong-secret");

      expect(response.status).toBe(400);
      expect(await WebhookEventModel.countDocuments()).toBe(0);
      expect((await reload(booking._id)).status).toBe("awaiting_payment");
    });

    it.each([
      ["amount", { amount: 100 }],
      ["currency", { currency: "USD" }],
    ])("does not confirm a payment with the wrong %s", async (_label, wrong) => {
      const { booking, id, orderId } = await orderedBooking();
      expect((await captured("evt_1", payment(orderId, wrong))).status).toBe(200);

      expect((await reload(booking._id)).status).toBe("awaiting_payment");
      const stored = await paymentFor(orderId);
      expect(stored.status).toBe("captured");
      expect(stored.flagReason).toBeTruthy();
      expect(await PayoutModel.countDocuments()).toBe(0);
      expect(await AuditLogModel.countDocuments({ action: "payment.alert" })).toBe(1);

      // A person decides what happens next: the unpaid-booking job leaves it alone.
      await runDueJobs(new Date(Date.now() + 72 * HOUR), { payments: null });
      expect((await reload(id)).status).toBe("awaiting_payment");
    });

    it("refunds in full a payment that arrives after cancellation", async () => {
      const { booking, orderId } = await orderedBooking();
      await BookingModel.updateOne({ _id: booking._id }, { $set: { status: "cancelled" } });
      expect((await captured("evt_1", payment(orderId))).status).toBe(200);

      await vi.waitFor(async () => expect((await RefundModel.findOne().lean<any>())?.razorpayRefundId).toBe("rfnd_1")); // any: untyped model
      const refund = (await RefundModel.findOne().lean<any>())!; // any: untyped model
      expect(razorpay.state.refundRequests).toEqual([{
        paymentId: "pay_1",
        amountPaise: TOTAL,
        idempotencyKey: String(refund._id),
        notes: { refundRecordId: String(refund._id), bookingId: String(booking._id) },
      }]);
      expect(await reload(booking._id)).toMatchObject({ status: "cancelled", paymentStatus: "refund_pending" });
      expect(await NotificationModel.countDocuments({ title: /refunded/ })).toBe(2);

      await captured("evt_2", payment(orderId));
      expect(await RefundModel.countDocuments()).toBe(1);

      await deliver("evt_3", "refund.processed", {
        refund: { entity: { id: "rfnd_1", payment_id: "pay_1", amount: TOTAL, status: "processed", notes: [] } },
      });
      expect((await reload(booking._id)).paymentStatus).toBe("refunded");
      expect(await paymentFor(orderId)).toMatchObject({ status: "refunded", refundedPaise: TOTAL });
      expect((await RefundModel.findOne().lean<any>())?.status).toBe("processed"); // any: untyped model
    });

    it("cancels and refunds when the client paid after the window closed", async () => {
      const { booking, orderId } = await orderedBooking();
      await BookingModel.updateOne({ _id: booking._id }, { $set: { awaitingPaymentUntil: new Date(Date.now() - HOUR) } });
      await captured("evt_1", payment(orderId));

      expect(await reload(booking._id)).toMatchObject({ status: "cancelled", paymentStatus: "refund_pending" });
      expect(await BlockedDateModel.countDocuments({ bookingId: booking._id })).toBe(0);
      await vi.waitFor(() => expect(razorpay.state.refundRequests).toHaveLength(1));
    });

    it("confirms when the client paid in time but the news arrived late", async () => {
      const { booking, orderId } = await orderedBooking();
      await BookingModel.updateOne({ _id: booking._id }, { $set: { awaitingPaymentUntil: new Date(Date.now() - HOUR) } });
      await captured("evt_1", payment(orderId, { created_at: Math.floor((Date.now() - 2 * HOUR) / 1_000) }));

      expect((await reload(booking._id)).status).toBe("confirmed");
    });

    it("refunds a second payment without touching the confirmed booking", async () => {
      const { booking, orderId } = await orderedBooking();
      await captured("evt_1", payment(orderId));
      await captured("evt_2", payment(orderId, { id: "pay_2" }));

      await vi.waitFor(() => expect(razorpay.state.refundRequests).toHaveLength(1));
      expect(razorpay.state.refundRequests[0]?.paymentId).toBe("pay_2");
      expect(await reload(booking._id)).toMatchObject({ status: "confirmed", paymentStatus: "paid" });
    });

    it("records a failed payment, tells the client, and keeps waiting", async () => {
      const { pair, booking, orderId } = await orderedBooking();
      await deliver("evt_1", "payment.failed", { payment: { entity: payment(orderId, { status: "failed" }) } });

      expect(await reload(booking._id)).toMatchObject({ status: "awaiting_payment", paymentStatus: "failed" });
      expect((await paymentFor(orderId)).status).toBe("failed");
      expect(await NotificationModel.countDocuments({ userId: pair.client._id, title: "Your payment didn't go through" })).toBe(1);

      // A retry on the same order succeeds; a late failure event then changes nothing.
      await captured("evt_2", payment(orderId, { id: "pay_2" }));
      await deliver("evt_3", "payment.failed", { payment: { entity: payment(orderId, { status: "failed" }) } });
      expect(await reload(booking._id)).toMatchObject({ status: "confirmed", paymentStatus: "paid" });
    });

    it("answers 200 and forgets the event when handling fails, so a redelivery works", async () => {
      const { booking, orderId } = await orderedBooking();
      const broken = vi.spyOn(PayoutModel, "create").mockRejectedValueOnce(new Error("database blip"));
      const first = await captured("evt_1", payment(orderId));
      broken.mockRestore();

      expect(first.status).toBe(200);
      expect(await WebhookEventModel.countDocuments()).toBe(0);
      expect((await reload(booking._id)).status).toBe("awaiting_payment");

      await captured("evt_1", payment(orderId));
      expect((await reload(booking._id)).status).toBe("confirmed");
    });
  });

  describe("POST /payments/verify", () => {
    const sign = (orderId: string) => createHmac("sha256", KEY_SECRET).update(`${orderId}|pay_1`).digest("hex");

    it("reports the current status and changes nothing", async () => {
      const { pair, booking, id, orderId } = await orderedBooking();
      const before = [await reload(booking._id), await paymentFor(orderId)];
      const response = await request(app).post("/payments/verify").set(clientAuth(pair))
        .send({ orderId, paymentId: "pay_1", signature: sign(orderId) });

      expect(response.status).toBe(200);
      expect(response.body.data).toEqual({ bookingId: id, bookingStatus: "awaiting_payment", paymentStatus: "pending" });
      expect([await reload(booking._id), await paymentFor(orderId)]).toEqual(before);
      expect(await WebhookEventModel.countDocuments()).toBe(0);
      expect(await PayoutModel.countDocuments()).toBe(0);
    });

    it("rejects a wrong signature and a stranger", async () => {
      const { pair, orderId } = await orderedBooking();
      const wrong = await request(app).post("/payments/verify").set(clientAuth(pair))
        .send({ orderId, paymentId: "pay_1", signature: "0".repeat(64) });
      expect(wrong.status).toBe(400);

      const stranger = await seedUser({ clerkUserId: "stranger-2", email: "s2@example.test", roles: ["client"] });
      const response = await request(app).post("/payments/verify").set(fakeAuth.authenticate(stranger.clerkUserId))
        .send({ orderId, paymentId: "pay_1", signature: sign(orderId) });
      expect(response.status).toBe(403);
    });
  });

  describe("reconcile", () => {
    const later = (minutes: number) => new Date(Date.now() + minutes * 60_000);

    it("applies a missed payment once, and only after ten minutes", async () => {
      const { booking, id, orderId } = await orderedBooking();
      razorpay.state.paymentsByOrder.set(orderId, [
        payment(orderId, { id: "pay_0", status: "failed" }),
        payment(orderId),
      ]);

      expect(await reconcilePayments(later(5), razorpay.gateway)).toBe(0);
      expect(await reconcilePayments(later(11), razorpay.gateway)).toBe(1);
      expect(await reconcilePayments(later(30), razorpay.gateway)).toBe(0);
      await captured("evt_late", payment(orderId));

      expect((await reload(booking._id)).status).toBe("confirmed");
      expect(await PayoutModel.countDocuments()).toBe(1);
      expect(await confirmations(id)).toBe(2);
    });

    it("runs before unpaid bookings are cancelled, however new the order is", async () => {
      const { booking, orderId } = await orderedBooking();
      await BookingModel.updateOne({ _id: booking._id }, { $set: { awaitingPaymentUntil: later(1) } });
      razorpay.state.paymentsByOrder.set(orderId, [payment(orderId)]);

      const summary = await runDueJobs(later(2), { payments: razorpay.gateway });
      expect(summary).toMatchObject({ paymentsReconciled: 1, unpaidBookingsCancelled: 0 });
      expect((await reload(booking._id)).status).toBe("confirmed");
    });

    it("sends a refund that failed earlier, with the same key, then records the result", async () => {
      const { booking, orderId } = await orderedBooking();
      await BookingModel.updateOne({ _id: booking._id }, { $set: { status: "cancelled" } });
      razorpay.state.refundError = new Error("network down");
      await captured("evt_1", payment(orderId));
      await vi.waitFor(() => expect(razorpay.state.refundRequests).toHaveLength(1));

      razorpay.state.refundError = null;
      await reconcilePayments(later(11), razorpay.gateway);
      expect(razorpay.state.refundRequests).toHaveLength(2);
      expect(razorpay.state.refundRequests[1]).toEqual(razorpay.state.refundRequests[0]);

      await reconcilePayments(later(25), razorpay.gateway);
      expect((await reload(booking._id)).paymentStatus).toBe("refunded");
      expect(razorpay.state.refundRequests).toHaveLength(2);
    });

    it("gives up on a refund Razorpay rejects and alerts", async () => {
      const { booking, orderId } = await orderedBooking();
      await BookingModel.updateOne({ _id: booking._id }, { $set: { status: "cancelled" } });
      razorpay.state.refundError = new RazorpayError(400, "The payment has been fully refunded already.");
      await captured("evt_1", payment(orderId));

      await vi.waitFor(async () => expect((await RefundModel.findOne().lean<any>())?.status).toBe("failed")); // any: untyped model
      expect(await AuditLogModel.countDocuments({ action: "payment.alert" })).toBe(1);
    });
  });

  describe("getPaymentReceipt", () => {
    const receipt = (headers: Record<string, string>, bookingId: string) =>
      request(app).post("/api/rpc").set(headers).send({ action: "getPaymentReceipt", input: { bookingId } });

    async function paidBooking() {
      const seeded = await orderedBooking();
      await captured("evt_paid", payment(seeded.orderId));
      return seeded;
    }

    it("has nothing to show before the money arrives", async () => {
      const { pair, id } = await orderedBooking();
      expect((await receipt(clientAuth(pair), id)).status).toBe(404);
    });

    it("returns totals that equal the stored fee snapshot and hide the artist's side", async () => {
      const { pair, id, booking } = await paidBooking();
      const response = await receipt(clientAuth(pair), id);
      const snapshot = (await reload(booking._id)).feeSnapshot;

      expect(response.status).toBe(200);
      expect(response.body.data).toMatchObject({
        bookingId: id,
        receiptNumber: expect.stringMatching(/^CG-\d{6}-[0-9A-F]{8}$/),
        agreedPaise: snapshot.agreedPaise,
        serviceFeePaise: snapshot.clientFeePaise,
        totalPaise: snapshot.clientTotalPaise,
        razorpayPaymentId: "pay_1",
        refunds: [],
      });
      expect(response.body.data.agreedPaise + response.body.data.serviceFeePaise).toBe(response.body.data.totalPaise);
      expect(JSON.stringify(response.body)).not.toMatch(/commission|payout/i);
    });

    it("is for the booking's client only", async () => {
      const { pair, id } = await paidBooking();
      const stranger = await seedUser({ clerkUserId: "receipt-stranger", email: "r@example.test", roles: ["client"] });
      expect((await receipt(fakeAuth.authenticate(stranger.clerkUserId), id)).status).toBe(403);
      expect((await receipt(fakeAuth.authenticate(pair.artist.clerkUserId), id)).status).toBe(403);
    });

    it("lists refunds on the receipt", async () => {
      const { pair, id, booking } = await paidBooking();
      const paid = (await PaymentModel.findOne({ bookingId: booking._id }).lean<any>())!; // any: untyped model
      await RefundModel.create({
        bookingId: booking._id,
        paymentId: paid._id,
        razorpayPaymentId: "pay_1",
        amountPaise: 50_000,
        reason: "Cancelled by the artist.",
        status: "processed",
        razorpayRefundId: "rfnd_x",
      });
      const response = await receipt(clientAuth(pair), id);
      expect(response.body.data.refunds).toEqual([
        { amountPaise: 50_000, status: "processed", reason: "Cancelled by the artist.", at: expect.any(String) },
      ]);
    });

    it("keeps the in-app receipt when the daily email quota is used up", async () => {
      await EmailLogModel.create({ day: istDateOnly(new Date()), count: EMAIL_DAILY_LIMIT });
      const sent: string[] = [];
      setNotificationEmailSenderForTests(async (message) => { sent.push(message.subject); });
      try {
        const { pair, id } = await paidBooking();
        await processPendingNotificationEmails();

        const notice = await NotificationModel.findOne({ dedupeKey: `booking:${id}:receipt` }).lean<any>(); // any: untyped model
        expect(notice).toMatchObject({ type: "payment_receipt", link: `/client/payments/${id}/receipt` });
        expect(sent).not.toContain("Your Cultgig payment receipt");
        expect(await EmailDeliveryModel.countDocuments({ notificationId: notice._id, status: "skipped" })).toBeGreaterThan(0);
        expect((await receipt(clientAuth(pair), id)).status).toBe(200);
      } finally {
        setNotificationEmailSenderForTests(null);
      }
    });

    it("sends the receipt email once while quota remains", async () => {
      const sent: string[] = [];
      setNotificationEmailSenderForTests(async (message) => { sent.push(message.subject); });
      try {
        const { id } = await paidBooking();
        await processPendingNotificationEmails();
        await captured("evt_paid_again", payment((await PaymentModel.findOne().lean<any>())!.razorpayOrderId)); // any: untyped model
        await processPendingNotificationEmails();
        expect(sent.filter((subject) => subject === "Your Cultgig payment receipt")).toHaveLength(1);
        expect(await NotificationModel.countDocuments({ dedupeKey: `booking:${id}:receipt` })).toBe(1);
      } finally {
        setNotificationEmailSenderForTests(null);
      }
    });
  });
});

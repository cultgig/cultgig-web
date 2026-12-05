import { Writable } from "node:stream";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import pino from "pino";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { env } from "../config/env";
import { logger, REDACT_PATHS } from "../lib/logger";
import { seal, unseal } from "../lib/payoutCrypto";
import { indexModels } from "../models";
import {
  ArtistProfileModel,
  AuditLogModel,
  BookingModel,
  NotificationModel,
  PaymentModel,
  PayoutMethodModel,
  PayoutModel,
  ReportModel,
} from "../models/Marketplace";
import { releaseDuePayouts } from "../modules/bookings/system";
import { setNotificationEmailAutoDispatchForTests } from "../modules/notifications";
import type { RazorpayGateway, RazorpayTransferEntity } from "../modules/payments/gateway";
import { applyRefund } from "../modules/payments/settle";
import { processPayouts } from "../modules/payouts/release";
import { applyTransfer, ensureHeldTransfer } from "../modules/payouts/route";
import { HOUR, seedBooking, seedPair, type Pair } from "./bookingFixtures";
import { clearCollections, createFakeAuthSession, seedUser } from "./helpers";

const UPI = "meera.secret@okaxis";
const ACCOUNT_NUMBER = "918273645012";

/** Remembers transfers the way Razorpay would; every other call is unused here. */
function fakeRoute() {
  const transfers = new Map<string, RazorpayTransferEntity>();
  const calls: string[] = [];
  const unused = async (): Promise<never> => { throw new Error("Not used by payouts."); };
  const gateway: RazorpayGateway = {
    keyId: "rzp_test_cultgig",
    keySecret: "secret",
    createOrder: unused,
    findOrdersByReceipt: unused,
    fetchOrderPayments: unused,
    createRefund: unused,
    fetchRefund: unused,
    async createTransfer({ accountId, amountPaise, onHold, notes }) {
      const id = `trf_${transfers.size + 1}`;
      calls.push(`create:${accountId}:${amountPaise}:${onHold}`);
      transfers.set(id, { id, amount: amountPaise, status: "processed", on_hold: onHold, settlement_status: onHold ? "on_hold" : "pending", notes });
      return transfers.get(id)!;
    },
    async fetchPaymentTransfers() {
      return [...transfers.values()];
    },
    async fetchTransfer(id) {
      return transfers.get(id)!;
    },
    async releaseTransfer(id) {
      calls.push(`release:${id}`);
      Object.assign(transfers.get(id)!, { on_hold: false, settlement_status: "pending" });
      return transfers.get(id)!;
    },
    async reverseTransfer(id) {
      calls.push(`reverse:${id}`);
      transfers.get(id)!.status = "reversed";
    },
  };
  return { gateway, transfers, calls };
}

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies, paymentGateway: null });
let replicaSet: MongoMemoryReplSet;
let admin: { _id: unknown; clerkUserId: string };

const rpc = (clerkUserId: string, action: string, input: unknown = {}) =>
  request(app).post("/api/rpc").set(fakeAuth.authenticate(clerkUserId)).send({ action, input });

/** A completed, paid booking with its payout, `hoursAgo` after completion. */
async function completed(hoursAgo = 25, mode: "manual" | "route" = "manual", pair?: Pair) {
  const seeded = pair ?? await seedPair();
  const completedAt = new Date(Date.now() - hoursAgo * HOUR);
  const booking = await seedBooking(seeded, "completed", new Date(completedAt.valueOf() - 4 * HOUR), {
    paymentStatus: "paid",
    completedAt,
  });
  await PaymentModel.create({
    bookingId: booking._id,
    razorpayOrderId: `order_${String(booking._id)}`,
    razorpayPaymentId: `pay_${String(booking._id)}`,
    amountPaise: 210_000,
    capturedPaise: 210_000,
    status: "paid",
  });
  const payout = await PayoutModel.create({ bookingId: booking._id, artistId: seeded.artist._id, amountPaise: 180_000, mode, status: "held" });
  return { pair: seeded, booking, payoutId: String(payout._id) };
}

const payoutNow = async (id: string) => (await PayoutModel.findById(id).lean<any>().exec())!; // any: untyped model

const link = (pair: Pair) => ArtistProfileModel.updateOne(
  { _id: pair.profile._id },
  { $set: { razorpayLinkedAccountId: `acc_${String(pair.profile._id).slice(-10)}`, payoutAccountStatus: "activated" } },
).exec();

const saveUpi = (pair: Pair) => rpc(pair.artist.clerkUserId, "savePayoutMethod", { method: { kind: "upi", upiId: UPI } });

async function pendingManual() {
  const seeded = await completed();
  await saveUpi(seeded.pair);
  await releaseDuePayouts();
  await processPayouts(new Date(), null);
  expect((await payoutNow(seeded.payoutId)).status).toBe("pending_manual");
  return seeded;
}

const report = (pair: Pair, bookingId: unknown) => ReportModel.create({
  reporterId: pair.client._id,
  targetType: "booking",
  targetId: bookingId,
  reason: "booking_problem",
  status: "open",
});

describe("payouts", () => {
  const previous = { key: env.PAYOUT_DATA_KEY, mode: env.PAYOUT_MODE, admins: env.ADMIN_USER_IDS };

  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-payout-tests" });
    await Promise.all(indexModels.map((model) => model.init()));
    setNotificationEmailAutoDispatchForTests(true);
  }, 120_000);
  beforeEach(async () => {
    await clearCollections();
    env.PAYOUT_DATA_KEY = "ab".repeat(32);
    env.PAYOUT_MODE = "manual";
    admin = await seedUser({ clerkUserId: "payout-admin", email: "admin@example.test", name: "Asha Admin", roles: ["client"] });
    env.ADMIN_USER_IDS = [admin.clerkUserId];
  });
  afterAll(async () => {
    Object.assign(env, { PAYOUT_DATA_KEY: previous.key, PAYOUT_MODE: previous.mode, ADMIN_USER_IDS: previous.admins });
    setNotificationEmailAutoDispatchForTests(false);
    await mongoose.disconnect();
    await replicaSet.stop();
  });

  it("stays held until 24 hours after completion, then becomes releasable", async () => {
    const { booking, payoutId } = await completed(23);
    await releaseDuePayouts();
    expect((await payoutNow(payoutId)).status).toBe("held");

    await releaseDuePayouts(new Date(Date.now() + 2 * HOUR));
    expect((await payoutNow(payoutId)).status).toBe("releasable");
    expect((await BookingModel.findById(booking._id).lean<any>().exec())!.payoutReleasableAt).toBeTruthy(); // any: untyped model
  });

  it("blocks release while a dispute is open, even after the payout was releasable", async () => {
    const early = await completed();
    await report(early.pair, early.booking._id);
    const late = await completed();
    await saveUpi(late.pair);
    await releaseDuePayouts();
    await report(late.pair, late.booking._id);
    await processPayouts(new Date(), null);

    expect((await payoutNow(early.payoutId)).status).toBe("held");
    expect((await payoutNow(late.payoutId)).status).toBe("releasable");
  });

  it("won't reveal or mark paid once a dispute opens on a queued payout", async () => {
    const { pair, booking, payoutId } = await pendingManual();
    await report(pair, booking._id);

    expect((await rpc(admin.clerkUserId, "revealPayoutMethod", { payoutId })).status).toBe(409);
    expect((await rpc(admin.clerkUserId, "markPayoutPaid", { payoutId, utr: "412345678901" })).status).toBe(409);
  });

  it("waits for a payout method in manual mode and asks once", async () => {
    const { payoutId } = await completed();
    await releaseDuePayouts();
    await processPayouts(new Date(), null);
    await processPayouts(new Date(Date.now() + 25 * HOUR), null);

    expect((await payoutNow(payoutId)).status).toBe("releasable");
    expect(await NotificationModel.countDocuments({ title: /Finish payout set-up to receive ₹1,800/ })).toBe(1);
  });

  it("encrypts payout details, shows only a mask, and never logs the plaintext", async () => {
    const lines: unknown[] = [];
    const spies = (["info", "warn", "error"] as const).map((level) =>
      vi.spyOn(logger, level).mockImplementation(((...args: unknown[]) => { lines.push(args); }) as never));
    const pair = await seedPair();

    const upi = await saveUpi(pair);
    const bank = await rpc(pair.artist.clerkUserId, "savePayoutMethod", {
      method: { kind: "bank", accountHolder: "Meera Rao", accountNumber: ACCOUNT_NUMBER, ifsc: "HDFC0001234" },
    });
    const read = await rpc(pair.artist.clerkUserId, "getPayoutSettings");
    const invalid = await rpc(pair.artist.clerkUserId, "savePayoutMethod", { method: { kind: "upi", upiId: "meera.secret" } });
    spies.forEach((spy) => spy.mockRestore());

    expect(upi.body.data.method.masked).toBe("••••@okaxis");
    expect(read.body.data.method.masked).toBe("Bank account ••••5012");
    expect(invalid.status).toBe(400);
    const stored = await PayoutMethodModel.findOne({ userId: pair.artist._id }).lean<any>().exec(); // any: untyped model
    const everything = JSON.stringify([upi.body, bank.body, read.body, invalid.body, stored, lines, await AuditLogModel.find().lean()]);
    expect(everything).not.toContain("meera.secret");
    expect(everything).not.toContain(ACCOUNT_NUMBER);
    expect(JSON.parse(unseal(stored, String(pair.artist._id)))).toMatchObject({ accountNumber: ACCOUNT_NUMBER });
  });

  it("will not open a record under another user or with a changed byte", () => {
    const sealed = seal(UPI, "user-a");
    expect(unseal(sealed, "user-a")).toBe(UPI);
    expect(() => unseal(sealed, "user-b")).toThrow();
    const bytes = Buffer.from(sealed.ciphertext, "base64");
    bytes[0] = bytes[0]! ^ 1;
    expect(() => unseal({ ...sealed, ciphertext: bytes.toString("base64") }, "user-a")).toThrow();
  });

  it("censors payout fields if they ever reach the logger", () => {
    let written = "";
    const stream = new Writable({ write(chunk, _encoding, done) { written += String(chunk); done(); } });
    pino({ redact: { paths: REDACT_PATHS, censor: "[REDACTED]" } }, stream)
      .info({ upiId: UPI, input: { method: { accountNumber: ACCOUNT_NUMBER } }, method: { upiId: UPI } });
    expect(written).toContain("[REDACTED]");
    expect(written).not.toContain(UPI);
    expect(written).not.toContain(ACCOUNT_NUMBER);
  });

  it("reveals to an admin with an audit record, and needs a UTR to mark paid", async () => {
    const { pair, payoutId } = await pendingManual();

    expect((await rpc(pair.artist.clerkUserId, "revealPayoutMethod", { payoutId })).status).toBe(403);
    const revealed = await rpc(admin.clerkUserId, "revealPayoutMethod", { payoutId });
    expect(revealed.body.data.method).toEqual({ kind: "upi", upiId: UPI });
    expect(await AuditLogModel.countDocuments({ action: "payout.method.revealed", targetId: payoutId })).toBe(1);

    for (const input of [{ payoutId }, { payoutId, utr: "" }, { payoutId, utr: "12" }]) {
      expect((await rpc(admin.clerkUserId, "markPayoutPaid", input)).status).toBe(400);
    }
    expect((await payoutNow(payoutId)).status).toBe("pending_manual");

    expect((await rpc(admin.clerkUserId, "markPayoutPaid", { payoutId, utr: "4123 4567 8901" })).status).toBe(200);
    expect(await payoutNow(payoutId)).toMatchObject({ status: "paid", utr: "412345678901" });
    const notice = await NotificationModel.findOne({ userId: pair.artist._id, type: "payout_paid" }).lean<any>().exec(); // any: untyped model
    expect(notice.body).toContain("UTR: 412345678901");
  });

  it("keeps a route payout releasable without a linked account, and retries a day later", async () => {
    env.PAYOUT_MODE = "route";
    const { pair, payoutId } = await completed(25, "route");
    const route = fakeRoute();
    await releaseDuePayouts();
    await processPayouts(new Date(), route.gateway);

    expect((await payoutNow(payoutId)).status).toBe("releasable");
    expect(route.calls).toEqual([]);
    expect(await NotificationModel.countDocuments({ userId: pair.artist._id, title: /Finish payout set-up/ })).toBe(1);

    await link(pair);
    await processPayouts(new Date(Date.now() + HOUR), route.gateway);
    expect(route.calls).toEqual([]);
    await processPayouts(new Date(Date.now() + 25 * HOUR), route.gateway);
    expect((await payoutNow(payoutId)).status).toBe("released");
    expect(route.calls[0]).toMatch(/^create:acc_.*:180000:false$/);
  });

  it("holds a transfer from capture, releases it, and marks it paid once settled", async () => {
    const { pair, payoutId } = await completed(25, "route");
    await link(pair);
    const route = fakeRoute();
    await ensureHeldTransfer(payoutId, route.gateway);
    await ensureHeldTransfer(payoutId, route.gateway);
    expect(route.calls).toHaveLength(1);
    expect(route.calls[0]).toMatch(/:true$/);

    await releaseDuePayouts();
    await processPayouts(new Date(), route.gateway);
    expect(route.calls[1]).toBe("release:trf_1");
    expect((await payoutNow(payoutId)).status).toBe("released");

    route.transfers.get("trf_1")!.settlement_status = "settled";
    await processPayouts(new Date(Date.now() + 7 * HOUR), route.gateway);
    expect((await payoutNow(payoutId)).status).toBe("paid");
  });

  it("marks a failed transfer from the webhook", async () => {
    const { pair, payoutId } = await completed(25, "route");
    await link(pair);
    const route = fakeRoute();
    await ensureHeldTransfer(payoutId, route.gateway);
    const session = await mongoose.startSession();
    await session.withTransaction(() => applyTransfer({ ...route.transfers.get("trf_1")!, status: "failed" }, { session, now: new Date() }));
    await session.endSession();

    expect((await payoutNow(payoutId)).status).toBe("failed");
  });

  it("reverses the transfer on a dispute and on a full refund", async () => {
    const disputed = await completed(1, "route");
    await link(disputed.pair);
    const refunded = await completed(1, "route");
    await link(refunded.pair);
    const route = fakeRoute();
    await ensureHeldTransfer(disputed.payoutId, route.gateway);
    const first = [...route.transfers.values()];
    route.transfers.clear();
    await ensureHeldTransfer(refunded.payoutId, route.gateway);
    // Distinct ids, as Razorpay would give.
    const second = route.transfers.get("trf_1")!;
    route.transfers.clear();
    route.transfers.set("trf_1", first[0]!);
    route.transfers.set("trf_2", { ...second, id: "trf_2" });
    await PayoutModel.updateOne({ _id: refunded.payoutId }, { $set: { razorpayTransferId: "trf_2" } });

    await report(disputed.pair, disputed.booking._id);
    const session = await mongoose.startSession();
    await session.withTransaction(() => applyRefund(
      { id: "rfnd_1", payment_id: `pay_${String(refunded.booking._id)}`, amount: 210_000, status: "processed", notes: [] },
      { session, now: new Date(), eventId: "test" },
    ));
    await session.endSession();
    await processPayouts(new Date(), route.gateway);

    expect(route.calls).toContain("reverse:trf_1");
    expect(route.calls).toContain("reverse:trf_2");
    expect(await payoutNow(disputed.payoutId)).toMatchObject({ status: "held", razorpayTransferId: "" });
    expect(await payoutNow(refunded.payoutId)).toMatchObject({ status: "reversed", reversalDue: false });
  });

  it("shows an artist only their own ledger and statements", async () => {
    const mine = await completed();
    const theirs = await completed();
    const me = mine.pair.artist.clerkUserId;

    const ledger = await rpc(me, "listEarnings");
    expect(ledger.body.data.items.map((item: { bookingId: string }) => item.bookingId)).toEqual([String(mine.booking._id)]);
    expect(ledger.body.data.items[0]).toMatchObject({ agreedPaise: 200_000, commissionPaise: 20_000, receivePaise: 180_000 });
    expect((await rpc(me, "getEarningsSummary")).body.data).toMatchObject({ heldPaise: 180_000, lifetimePaise: 180_000, thisMonthPaise: 180_000 });
    expect((await rpc(me, "getCommissionStatement", { bookingId: String(mine.booking._id) })).status).toBe(200);
    expect((await rpc(me, "getCommissionStatement", { bookingId: String(theirs.booking._id) })).status).toBe(404);
    expect((await rpc(me, "getPayout", { payoutId: theirs.payoutId })).status).toBe(403);
    // An artist id can't be passed in at all.
    expect((await rpc(me, "listEarnings", { artistId: String(theirs.pair.artist._id) })).status).toBe(400);
    expect((await rpc(mine.pair.client.clerkUserId, "listEarnings")).status).toBe(403);
    expect((await rpc(me, "listPayoutQueue")).status).toBe(403);
  });

  it("asks an admin to onboard a route artist without taking any KYC", async () => {
    env.PAYOUT_MODE = "route";
    const pair = await seedPair();
    const me = pair.artist.clerkUserId;

    expect((await rpc(me, "startPayoutSetup", { pan: "ABCDE1234F" })).status).toBe(400);
    expect((await rpc(me, "startPayoutSetup")).body.data.setupStatus).toBe("created");
    const set = await rpc(admin.clerkUserId, "setLinkedAccount", { artistUserId: String(pair.artist._id), accountId: "acc_TestAccount1", status: "activated" });
    expect(set.status).toBe(200);
    expect((await rpc(me, "getPayoutSettings")).body.data.setupStatus).toBe("activated");
    expect(await NotificationModel.countDocuments({ userId: admin._id, title: /payout set-up/ })).toBe(1);
  });
});

import mongoose from "mongoose";
import pino from "pino";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { env } from "../config/env";
import { logger, REDACT_PATHS } from "../lib/logger";
import { indexModels } from "../models";
import {
  ArtistProfileModel,
  BlockedDateModel,
  BookingModel,
  GigModel,
  InquiryModel,
  JobLockModel,
  MediaAssetModel,
  NotificationModel,
  OfferModel,
  PaymentModel,
  PayoutModel,
  ReportModel,
} from "../models/Marketplace";
import { JOB_STEPS, runDueJobs, type JobSummary } from "../modules/jobs";
import type { MediaCloudinaryAdapter } from "../modules/media/actions";
import {
  setNotificationEmailAutoDispatchForTests,
  setNotificationEmailSenderForTests,
} from "../modules/notifications";
import { HOUR, istSlot, seedBooking, seedPair } from "./bookingFixtures";
import { clearCollections, createFakeAuthSession } from "./helpers";

// Real "now": some steps select records by the creation time mongoose stamps on them.
const NOW = new Date(Math.floor(Date.now() / 60_000) * 60_000);
const at = (hours: number) => new Date(NOW.valueOf() + hours * HOUR);

const destroyed: string[] = [];
const media = {
  cloudName: "test",
  destroy: async (publicId: string) => { destroyed.push(publicId); },
  getResource: async () => { throw new Error("not used"); },
} as unknown as MediaCloudinaryAdapter;

const idle = Object.fromEntries(JOB_STEPS.map((step) => [step, 0])) as JobSummary;
const run = (now = NOW) => runDueJobs(now, { media });
const statusOf = async (id: unknown) => (await BookingModel.findById(id).lean().exec())?.status;

let replicaSet: MongoMemoryReplSet;

beforeAll(async () => {
  replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-job-tests" });
  await Promise.all(indexModels.map((model) => model.init()));
}, 120_000);
beforeEach(async () => {
  await clearCollections();
  destroyed.length = 0;
  setNotificationEmailAutoDispatchForTests(true);
  // Never let a test reach a real mail provider.
  setNotificationEmailSenderForTests(async () => {});
});
afterEach(() => {
  setNotificationEmailAutoDispatchForTests(false);
  setNotificationEmailSenderForTests(null);
});
afterAll(async () => {
  await mongoose.disconnect();
  await replicaSet.stop();
});

describe("runDueJobs", () => {
  it("expires only pending offers past their expiry", async () => {
    const pair = await seedPair();
    const stale = await seedBooking(pair, "negotiating", at(240));
    const fresh = await seedBooking(pair, "negotiating", at(240));
    const offer = { bookingVersion: 1, version: 1, fromRole: "artist", amountPaise: 200_000 };
    await OfferModel.create({ ...offer, bookingId: stale._id, expiresAt: at(-1) });
    await OfferModel.create({ ...offer, bookingId: fresh._id, expiresAt: at(1) });

    expect(await run()).toMatchObject({ offersExpired: 1 });
    expect((await OfferModel.findOne({ bookingId: stale._id }).lean().exec())?.status).toBe("expired");
    expect((await OfferModel.findOne({ bookingId: fresh._id }).lean().exec())?.status).toBe("pending");
    expect(await run()).toMatchObject({ offersExpired: 0 });
  });

  it("cancels unpaid bookings, releases the hold and notifies both, once", async () => {
    const pair = await seedPair();
    const overdue = await seedBooking(pair, "awaiting_payment", at(240), { awaitingPaymentUntil: at(-1) });
    const waiting = await seedBooking(pair, "awaiting_payment", at(264), { awaitingPaymentUntil: at(1) });
    const moneyMoved = await seedBooking(pair, "awaiting_payment", at(288), { awaitingPaymentUntil: at(-1) });
    await PaymentModel.create({ bookingId: moneyMoved._id, razorpayOrderId: "order_1", amountPaise: 210_000, status: "captured" });
    await BlockedDateModel.create({ artistId: pair.profile._id, date: overdue.eventDate, reason: "hold", bookingId: overdue._id });

    expect(await run()).toMatchObject({ unpaidBookingsCancelled: 1 });

    const cancelled = await BookingModel.findById(overdue._id).lean().exec();
    expect(cancelled).toMatchObject({ status: "cancelled", cancelledBy: "system" });
    expect(await statusOf(waiting._id)).toBe("awaiting_payment");
    expect(await statusOf(moneyMoved._id)).toBe("awaiting_payment");
    expect(await BlockedDateModel.countDocuments()).toBe(0);
    expect(await NotificationModel.countDocuments({ title: "Booking cancelled: payment window ended" })).toBe(2);

    expect(await run()).toMatchObject({ unpaidBookingsCancelled: 0 });
    expect(await NotificationModel.countDocuments({ title: "Booking cancelled: payment window ended" })).toBe(2);
  });

  it("starts confirmed events at their start time", async () => {
    const pair = await seedPair();
    const due = await seedBooking(pair, "confirmed", at(1));

    expect(await run()).toMatchObject({ eventsStarted: 0 });
    expect(await run(at(1))).toMatchObject({ eventsStarted: 1 });
    expect(await statusOf(due._id)).toBe("in_progress");
    expect(await run(at(1))).toMatchObject({ eventsStarted: 0 });
  });

  it("auto-completes after the confirmation window, leaving disputes alone", async () => {
    const pair = await seedPair();
    const due = await seedBooking(pair, "completion_pending", at(-80), { completionDueAt: at(-1) });
    const notYet = await seedBooking(pair, "completion_pending", at(-24), { completionDueAt: at(48) });
    const disputed = await seedBooking(pair, "disputed", at(-80), { completionDueAt: at(-1) });

    expect(await run()).toMatchObject({ bookingsAutoCompleted: 1 });
    expect(await statusOf(due._id)).toBe("completed");
    expect(await statusOf(notYet._id)).toBe("completion_pending");
    expect(await statusOf(disputed._id)).toBe("disputed");
    expect(await run()).toMatchObject({ bookingsAutoCompleted: 0 });
    expect((await ArtistProfileModel.findById(pair.profile._id).lean().exec())?.completedBookings).toBe(1);
  });

  it("marks a payout releasable only for paid, unreported bookings past the hold", async () => {
    const pair = await seedPair();
    const completed = { completedAt: at(-25), paymentStatus: "paid" };
    const due = await seedBooking(pair, "completed", at(-100), completed);
    const held = await seedBooking(pair, "completed", at(-101), completed);
    await seedBooking(pair, "completed", at(-102), { completedAt: at(-25), paymentStatus: "provider_unavailable" });
    await seedBooking(pair, "completed", at(-103), { completedAt: at(-23), paymentStatus: "paid" });
    await PayoutModel.create({ bookingId: held._id, artistId: pair.artist._id, amountPaise: 180_000, mode: "manual", status: "held", releaseAfter: at(-1) });
    await ReportModel.create({ reporterId: pair.client._id, targetType: "booking", targetId: held._id, reason: "booking_problem", status: "open" });

    expect(await run()).toMatchObject({ payoutsReleasable: 1 });
    const payouts = await PayoutModel.find().sort({ createdAt: 1 }).lean().exec();
    expect(payouts.map((payout) => [String(payout.bookingId), payout.status, payout.amountPaise])).toEqual([
      [String(held._id), "held", 180_000],
      [String(due._id), "releasable", 180_000],
    ]);
    expect(await run()).toMatchObject({ payoutsReleasable: 0 });

    await ReportModel.updateMany({}, { status: "resolved" });
    expect(await run()).toMatchObject({ payoutsReleasable: 1 });
    expect((await PayoutModel.findOne({ bookingId: held._id }).lean().exec())?.status).toBe("releasable");
  });

  it("sends 48-hour reminders and expires week-old inquiries once", async () => {
    const pair = await seedPair();
    await seedBooking(pair, "confirmed", at(48));
    await InquiryModel.create({
      artistId: pair.profile._id,
      clientId: pair.client._id,
      eventTitle: "Housewarming",
      eventType: "Private party",
      ...istSlot(at(500)),
      city: "Mumbai",
      message: "Are you free?",
      expiresAt: at(-1),
    });

    expect(await run()).toMatchObject({ eventReminders: 2, inquiriesExpired: 1 });
    expect(await run()).toMatchObject({ eventReminders: 0, inquiriesExpired: 0 });
  });

  it("sends the gig-match digest once per Indian day", async () => {
    const pair = await seedPair();
    const gig = {
      clientId: pair.client._id,
      category: "music-and-bands",
      description: "Live set for a launch",
      city: "Mumbai",
      venueType: "indoor",
      eventDate: istSlot(at(500)).eventDate,
      startTime: "18:00",
      durationHours: 2,
      budgetMinPaise: 100_000,
      budgetMaxPaise: 300_000,
      status: "open",
      expiresAt: at(400),
    };
    await GigModel.create({ ...gig, title: "First gig" });

    expect(await run()).toMatchObject({ gigMatchDigests: 1 });
    await GigModel.create({ ...gig, title: "Second gig" });
    expect(await run()).toMatchObject({ gigMatchDigests: 0 });
    expect(await NotificationModel.countDocuments({ type: "gig_matches_digest" })).toBe(1);
    const lock = await JobLockModel.findOne({ name: "gigMatchDigest" }).lean().exec();
    // Locked until the next midnight in India (18:30 UTC).
    expect(lock?.lockedUntil.toISOString()).toMatch(/T18:30:00\.000Z$/);
  });

  it("removes orphaned media once", async () => {
    const pair = await seedPair();
    await MediaAssetModel.create({ ownerId: pair.artist._id, publicId: "orphan-1", purpose: "portfolioImage", resourceType: "image", bytes: 10, mime: "image/jpeg", status: "orphan" });

    expect(await run()).toMatchObject({ mediaRemoved: 1 });
    expect(await run()).toMatchObject({ mediaRemoved: 0 });
    expect(destroyed).toEqual(["orphan-1"]);
  });

  it("returns a count for every step when there is nothing to do", async () => {
    expect(await run()).toEqual(idle);
  });

  it("logs a failing step and carries on with the rest", async () => {
    const log = vi.spyOn(logger, "error").mockImplementation(() => {});
    const later = vi.fn(async () => 3);

    const summary = await runDueJobs(NOW, {
      media,
      steps: { eventsStarted: async () => { throw new Error("boom"); }, inquiriesExpired: later },
    });

    expect(summary).toMatchObject({ eventsStarted: "failed", inquiriesExpired: 3, mediaRemoved: 0 });
    expect(later).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ step: "eventsStarted", error: "boom" }), "Job step failed.");
    log.mockRestore();
    // The lease was released despite the failure.
    expect(await run()).toEqual(idle);
  });

  it("never lets two runs overlap, and recovers from an abandoned lease", async () => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => { finish = resolve; });
    const slow = vi.fn(async () => { await gate; return 1; });

    const first = runDueJobs(NOW, { media, steps: { offersExpired: slow } });
    await vi.waitFor(() => expect(slow).toHaveBeenCalled());
    expect(await run()).toBeNull();
    finish();
    expect(await first).toMatchObject({ offersExpired: 1 });
    expect(await run()).toEqual(idle);

    await JobLockModel.updateOne({ name: "runDueJobs" }, { lockedUntil: at(1), owner: "crashed" });
    expect(await run()).toBeNull();
    expect(await run(at(2))).toEqual(idle);
  });

  it("lets exactly one of several simultaneous runs through", async () => {
    const results = await Promise.all([run(), run(), run()]);
    expect(results.filter((result) => result !== null)).toHaveLength(1);
    expect(await JobLockModel.countDocuments({ name: "runDueJobs" })).toBe(1);
  });
});

describe("POST /internal/jobs/run", () => {
  const SECRET = "test-cron-secret-value";
  const previous = env.CRON_SECRET;
  beforeEach(() => { env.CRON_SECRET = SECRET; });
  afterAll(() => { env.CRON_SECRET = previous; });

  const build = () => createApp({ authDependencies: createFakeAuthSession().authDependencies, mediaDependencies: media });
  const call = (app: ReturnType<typeof build>, headers: Record<string, string> = {}) =>
    request(app).post("/internal/jobs/run").set(headers);

  it("requires the exact secret in x-cron-secret", async () => {
    const app = build();
    for (const headers of [
      {},
      { "x-cron-secret": "wrong" },
      { "x-cron-secret": `${SECRET}x` },
      { Authorization: `Bearer ${SECRET}` },
    ] as Record<string, string>[]) {
      const response = await call(app, headers);
      expect(response.status, JSON.stringify(headers)).toBe(401);
    }
    const accepted = await call(app, { "x-cron-secret": SECRET });
    expect(accepted.status).toBe(200);
    expect(accepted.body.data).toEqual(idle);
  });

  it("refuses everything when no secret is configured", async () => {
    env.CRON_SECRET = undefined;
    expect((await call(build(), { "x-cron-secret": "" })).status).toBe(401);
  });

  it("reports a skipped run and is rate limited", async () => {
    await JobLockModel.create({ name: "runDueJobs", lockedUntil: new Date(Date.now() + HOUR) });
    const app = build();
    const first = await call(app, { "x-cron-secret": SECRET });
    expect(first.body.data).toEqual({ skipped: true });
    for (let index = 0; index < 9; index += 1) await call(app, { "x-cron-secret": "wrong" });
    expect((await call(app, { "x-cron-secret": SECRET })).status).toBe(429);
  });
});

describe("opportunistic sweep", () => {
  it("runs after ordinary requests at most once a minute, without being awaited", async () => {
    let clock = 1_000_000;
    // Never resolves: the response must not depend on it.
    const sweep = vi.fn(() => new Promise<never>(() => {}));
    const app = createApp({
      authDependencies: createFakeAuthSession().authDependencies,
      opportunisticSweep: { run: sweep, isReady: () => true, now: () => clock },
    });
    const ordinary = () => request(app).get("/anything");

    await request(app).get("/health");
    expect(sweep).not.toHaveBeenCalled();
    await ordinary();
    await vi.waitFor(() => expect(sweep).toHaveBeenCalledTimes(1));
    clock += 59_000;
    await ordinary();
    expect(sweep).toHaveBeenCalledTimes(1);
    clock += 1_000;
    await ordinary();
    await vi.waitFor(() => expect(sweep).toHaveBeenCalledTimes(2));
  });
});

describe("log redaction", () => {
  it("never writes the cron secret to request logs", () => {
    const lines: string[] = [];
    const probe = pino({ redact: { paths: REDACT_PATHS, censor: "[REDACTED]" } }, { write: (line: string) => { lines.push(line); } });
    probe.info({ req: { headers: { "x-cron-secret": "leak-me", authorization: "Bearer leak-me-too" } } });
    expect(lines.join("")).not.toContain("leak-me");
    expect(lines.join("")).toContain("[REDACTED]");
  });
});

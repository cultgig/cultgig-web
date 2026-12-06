import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BookingLifecycleStatus } from "../../../src/types/marketplace";
import { createApp } from "../app";
import { env } from "../config/env";
import { indexModels } from "../models";
import { ArtistProfileModel, AuditLogModel, BookingModel, EmailDeliveryModel, NotificationModel, ReportModel, ReviewModel } from "../models/Marketplace";
import { queueDueReviewReminders, setNotificationEmailAutoDispatchForTests } from "../modules/notifications";
import { replyToReview } from "../modules/reviews/actions";
import { asActor, HOUR, seedBooking, seedPair, type Pair } from "./bookingFixtures";
import { clearCollections, createFakeAuthSession, seedUser } from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });
let replicaSet: MongoMemoryReplSet;
let staffId = "";

const rpc = (clerkUserId: string, action: string, input: unknown = {}) =>
  request(app).post("/api/rpc").set(fakeAuth.authenticate(clerkUserId)).send({ action, input });

const booked = (pair: Pair, status: BookingLifecycleStatus = "completed") =>
  seedBooking(pair, status, new Date(Date.now() - 48 * HOUR));

async function review(pair: Pair, rating: number, text = "Lovely set.") {
  const booking = await booked(pair);
  const response = await rpc(pair.client.clerkUserId, "submitReview", { bookingId: String(booking._id), rating, text });
  expect(response.status).toBe(200);
  return response.body.data.reviewId as string;
}

async function totals(pair: Pair) {
  const profile = await ArtistProfileModel.findById(pair.profile._id).select("ratingAvg ratingCount").lean<{ ratingAvg: number; ratingCount: number }>();
  return [profile?.ratingAvg, profile?.ratingCount];
}

const report = (pair: Pair, reviewId: string) =>
  rpc(pair.artist.clerkUserId, "reportReview", { reviewId, reason: "This was not my event." });

const decide = async (reviewId: string, hide: boolean) => {
  const open = await ReportModel.findOne({ targetId: reviewId, status: "open" }).lean<{ _id: unknown }>();
  return rpc(staffId, "adminDecideReview", { reportId: String(open?._id), hide });
};

const publicReviews = async (pair: Pair, cursor?: unknown) =>
  (await request(app).post("/api/rpc").send({ action: "getPublicArtist", input: { slug: pair.profile.slug, ...(cursor ? { cursor } : {}) } })).body.data;

describe("reviews", () => {
  const previousAdmins = env.ADMIN_USER_IDS;

  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-reviews" });
    await Promise.all(indexModels.map((model) => model.init()));
    setNotificationEmailAutoDispatchForTests(true);
  }, 120_000);
  beforeEach(async () => {
    await clearCollections();
    const staff = await seedUser({ clerkUserId: "staff-reviews", email: "staff@example.test", name: "Asha Staff", roles: ["client"] });
    staffId = staff.clerkUserId;
    env.ADMIN_USER_IDS = [staffId];
  });
  afterAll(async () => {
    env.ADMIN_USER_IDS = previousAdmins;
    setNotificationEmailAutoDispatchForTests(false);
    await mongoose.disconnect();
    await replicaSet.stop();
  });

  it("takes a review only for a completed booking", async () => {
    const pair = await seedPair();
    for (const status of ["awaiting_payment", "confirmed", "in_progress", "completion_pending", "disputed", "cancelled"] as const) {
      const booking = await booked(pair, status);
      const response = await rpc(pair.client.clerkUserId, "submitReview", { bookingId: String(booking._id), rating: 5, text: "" });
      expect(response.body.error.code, status).toBe("invalid_transition");
    }
    expect(await ReviewModel.countDocuments()).toBe(0);
    expect(await totals(pair)).toEqual([0, 0]);
  });

  it("takes it only from the client who booked", async () => {
    const pair = await seedPair();
    const other = await seedPair();
    const booking = await booked(pair);
    const input = { bookingId: String(booking._id), rating: 5, text: "" };
    for (const clerkUserId of [other.client.clerkUserId, pair.artist.clerkUserId, other.artist.clerkUserId]) {
      expect((await rpc(clerkUserId, "submitReview", input)).status).toBeGreaterThanOrEqual(403);
    }
    expect((await request(app).post("/api/rpc").send({ action: "submitReview", input })).status).toBe(401);
    expect(await ReviewModel.countDocuments()).toBe(0);
  });

  it("takes one review per booking, even when sent twice at once", async () => {
    const pair = await seedPair();
    const booking = await booked(pair);
    const send = (rating: number) => rpc(pair.client.clerkUserId, "submitReview", { bookingId: String(booking._id), rating, text: "" });
    const both = await Promise.all([send(5), send(5)]);
    expect(both.map((response) => response.status).sort()).toEqual([200, 409]);
    expect((await send(1)).body.error.code).toBe("duplicate");
    expect(await ReviewModel.countDocuments()).toBe(1);
    expect(await totals(pair)).toEqual([5, 1]);
    expect(await NotificationModel.countDocuments({ userId: pair.artist._id, type: "review_received" })).toBe(1);
  });

  it("masks contact details and checks the limits", async () => {
    const pair = await seedPair();
    const booking = await booked(pair);
    const bookingId = String(booking._id);
    for (const input of [{ rating: 0 }, { rating: 6 }, { rating: 4.5 }, { rating: 5, text: "a".repeat(1_001) }]) {
      expect((await rpc(pair.client.clerkUserId, "submitReview", { bookingId, text: "", ...input })).status).toBe(400);
    }
    const sent = await rpc(pair.client.clerkUserId, "submitReview", { bookingId, rating: 5, text: "Call them on 98765 43210" });
    expect(sent.body.data.masked).toBe(true);
    expect((await ReviewModel.findOne().lean<{ text: string }>())?.text).toBe("••••");
    const reply = await rpc(pair.artist.clerkUserId, "replyToReview", { reviewId: sent.body.data.reviewId, text: "Write to me at meera@example.com" });
    expect(reply.body.data.reply).toBe("••••");
    expect((await rpc(pair.artist.clerkUserId, "replyToReview", { reviewId: sent.body.data.reviewId, text: "a".repeat(601) })).status).toBe(400);
  });

  it("allows one reply, editable for 24 hours", async () => {
    const pair = await seedPair();
    const reviewId = await review(pair, 4);
    const actor = asActor(pair.artist, "artist");
    const start = new Date();
    const after = (hours: number) => new Date(start.valueOf() + hours * HOUR);

    await replyToReview(actor, { reviewId, text: "Thank you!" }, start);
    // A second go edits the same reply and does not restart the clock.
    await replyToReview(actor, { reviewId, text: "Thank you so much!" }, after(23));
    await expect(replyToReview(actor, { reviewId, text: "One more change" }, after(24))).rejects.toMatchObject({ code: "invalid_transition" });

    const stored = await ReviewModel.findById(reviewId).lean<{ artistReply: string; artistRepliedAt: Date }>();
    expect(stored).toMatchObject({ artistReply: "Thank you so much!", artistRepliedAt: start });
    expect((await publicReviews(pair)).reviews).toMatchObject([{ reply: "Thank you so much!" }]);
  });

  it("keeps one artist's reviews away from another", async () => {
    const pair = await seedPair();
    const other = await seedPair();
    const reviewId = await review(pair, 2);

    expect((await rpc(other.artist.clerkUserId, "listMyReviews")).body.data).toMatchObject({ items: [], ratingCount: 0 });
    expect((await rpc(other.artist.clerkUserId, "replyToReview", { reviewId, text: "Not mine" })).status).toBe(404);
    expect((await report(other, reviewId)).status).toBe(404);
    expect((await rpc(pair.client.clerkUserId, "replyToReview", { reviewId, text: "Hello" })).status).toBe(403);
    expect((await rpc(pair.client.clerkUserId, "listMyReviews")).status).toBe(403);
    // Staff pass role checks, but a review that isn't theirs still can't be answered.
    expect((await rpc(staffId, "replyToReview", { reviewId, text: "Hello" })).status).toBe(404);
    expect(await ReviewModel.findById(reviewId).lean()).toMatchObject({ artistReply: "", status: "visible" });
    expect(await ReportModel.countDocuments()).toBe(0);
  });

  it("lists only the client's own reviews with the artist's reply", async () => {
    const pair = await seedPair();
    const other = await seedPair();
    const reviewId = await review(pair, 4);
    await rpc(pair.artist.clerkUserId, "replyToReview", { reviewId, text: "Thanks for having me!" });

    const listed = await rpc(pair.client.clerkUserId, "listMyClientReviews");
    expect(listed.body.data.items).toMatchObject([{
      id: reviewId,
      artistName: pair.profile.displayName,
      artistSlug: pair.profile.slug,
      rating: 4,
      reply: "Thanks for having me!",
    }]);
    expect((await rpc(other.client.clerkUserId, "listMyClientReviews")).body.data.items).toEqual([]);
    expect((await rpc(pair.artist.clerkUserId, "listMyClientReviews")).status).toBe(403);
  });

  it("lets a client report only an artist reply to their own review", async () => {
    const pair = await seedPair();
    const reviewId = await review(pair, 5);
    const input = {
      targetType: "review",
      targetId: reviewId,
      reason: "Inappropriate or abusive reply",
      details: "The artist's reply contains abusive language.",
    };
    expect((await rpc(pair.client.clerkUserId, "report", input)).status).toBe(404);
    await rpc(pair.artist.clerkUserId, "replyToReview", { reviewId, text: "A reply from the artist." });
    expect((await rpc(pair.client.clerkUserId, "report", input)).status).toBe(200);
    expect(await ReportModel.findOne({ targetId: reviewId }).lean()).toMatchObject({
      reporterId: pair.client._id,
      targetType: "review",
      reason: input.reason,
      details: input.details,
    });
    expect(await ReviewModel.findById(reviewId).lean()).toMatchObject({ status: "visible", artistReply: "A reply from the artist." });
  });

  it("queues one in-app review reminder after 24 hours without creating email delivery", async () => {
    const pair = await seedPair();
    const now = new Date();
    const due = await booked(pair);
    const alreadyReviewed = await booked(pair);
    const completedAt = new Date(now.valueOf() - 25 * HOUR);
    await BookingModel.updateOne({ _id: due._id }, { $set: { completedAt } });
    await BookingModel.updateOne({ _id: alreadyReviewed._id }, { $set: { completedAt } });
    const savedReview = await rpc(pair.client.clerkUserId, "submitReview", {
      bookingId: String(alreadyReviewed._id),
      rating: 5,
      text: "A lovely experience with a wonderful artist.",
    });
    expect(savedReview.status).toBe(200);

    expect(await queueDueReviewReminders(now)).toBe(1);
    expect(await queueDueReviewReminders(now)).toBe(0);
    const reminder = await NotificationModel.findOne({ userId: pair.client._id, type: "review_reminder" }).lean();
    expect(reminder?.link).toBe(`/bookings/${String(due._id)}`);
    expect(await NotificationModel.countDocuments({ userId: pair.client._id, type: "review_reminder" })).toBe(1);
    expect(await EmailDeliveryModel.countDocuments({ notificationId: reminder?._id })).toBe(0);
  });

  it("keeps the average right through adds, reports and staff decisions", async () => {
    const pair = await seedPair();
    const five = await review(pair, 5);
    const four = await review(pair, 4);
    const one = await review(pair, 1);
    expect(await totals(pair)).toEqual([10 / 3, 3]);

    expect((await report(pair, one)).status).toBe(200);
    expect((await report(pair, one)).status).toBe(200);
    expect(await ReportModel.countDocuments()).toBe(1);
    // Reported, still public and still counted.
    expect(await totals(pair)).toEqual([10 / 3, 3]);
    expect((await publicReviews(pair)).reviews).toHaveLength(3);
    expect((await rpc(pair.artist.clerkUserId, "listMyReviews")).body.data.items[0]).toMatchObject({ id: one, reported: true });

    const open = await ReportModel.findOne({ targetId: one }).lean<{ _id: unknown }>();
    expect((await rpc(staffId, "adminResolveReport", { reportId: String(open?._id) })).status).toBe(400);
    expect((await rpc(staffId, "adminListReports", { queue: "reports" })).body.data.items).toMatchObject([{ review: { rating: 1, text: "Lovely set." } }]);
    expect((await decide(one, true)).status).toBe(200);
    expect(await totals(pair)).toEqual([4.5, 2]);
    expect((await publicReviews(pair)).reviews.map((item: { id: string }) => item.id)).toEqual([four, five]);
    expect((await rpc(staffId, "adminDecideReview", { reportId: String(open?._id), hide: true })).status).toBe(409);
    expect(await totals(pair)).toEqual([4.5, 2]);
    expect((await report(pair, one)).status).toBe(404);

    expect((await report(pair, four)).status).toBe(200);
    expect((await decide(four, false)).status).toBe(200);
    expect(await totals(pair)).toEqual([4.5, 2]);
    expect(await ReviewModel.findById(four).lean()).toMatchObject({ status: "visible" });
    expect((await report(pair, four)).body.error.code).toBe("conflict");
    expect(await AuditLogModel.countDocuments({ action: "review.decided" })).toBe(2);
  });

  it("pages newest first, publicly and for the artist", async () => {
    const pair = await seedPair();
    const ids: string[] = [];
    for (let index = 0; index < 12; index += 1) ids.unshift(await review(pair, 5));

    const first = await publicReviews(pair);
    const second = await publicReviews(pair, first.nextCursor);
    expect([...first.reviews, ...second.reviews].map((item: { id: string }) => item.id)).toEqual(ids);
    expect(second.nextCursor).toBeNull();

    const mine = (await rpc(pair.artist.clerkUserId, "listMyReviews")).body.data;
    const rest = (await rpc(pair.artist.clerkUserId, "listMyReviews", { cursor: mine.nextCursor })).body.data;
    expect([...mine.items, ...rest.items].map((item: { id: string }) => item.id)).toEqual(ids);
    expect(mine).toMatchObject({ ratingAvg: 5, ratingCount: 12 });
  });

  it("does not tell the public who reviewed, or that a review was reported", async () => {
    const pair = await seedPair();
    const reviewId = await review(pair, 3);
    await report(pair, reviewId);
    const stranger = await seedPair();
    // The snapshot no longer carries other people's reviews; the public profile does, masked.
    const snapshot = (await rpc(stranger.client.clerkUserId, "snapshot")).body.data;
    expect(snapshot.reviews).toEqual([]);
    const [publicReview] = (await publicReviews(pair)).reviews;
    expect(publicReview).toMatchObject({ id: reviewId, reviewerName: "Verified client" });
    for (const hidden of ["reviewerUserId", "bookingId", "reported", "clientId"]) expect(publicReview).not.toHaveProperty(hidden);
  });
});

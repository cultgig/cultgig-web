import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { computeBookingFees } from "../../../src/domain/fees";
import { acceptOffer } from "../modules/proposals/actions";
import { createApp } from "../app";
import { indexModels } from "../models";
import {
  ArtistProfileModel,
  BlockedDateModel,
  BookingModel,
  ConversationModel,
  MessageModel,
  NotificationModel,
  OfferModel,
} from "../models/Marketplace";
import {
  clearCollections,
  createFakeAuthSession,
  seedUser,
} from "./helpers";
import type { AuthenticatedUser } from "../middleware/auth";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });
const EVENT_DATE = "2099-01-15";
const EVENT_TIME = "18:00";

let replicaSet: MongoMemoryReplSet;
let sequence = 0;

const rpc = (headers: Record<string, string>, action: string, input: unknown) =>
  request(app).post("/api/rpc").set(headers).send({ action, input });

async function setupScenario(options: {
  withConversation?: boolean;
  offerVersion?: number;
  offerRole?: "artist" | "client";
  offerExpiry?: Date;
  bookingVersion?: number;
} = {}) {
  const suffix = ++sequence;
  const artist = await seedUser({
    clerkUserId: `offer-artist-${suffix}`,
    name: "Meera Artist",
    roles: ["artist"],
  });
  const client = await seedUser({
    clerkUserId: `offer-client-${suffix}`,
    name: "Riya Client",
    roles: ["client"],
  });
  const profile = await ArtistProfileModel.create({
    userId: artist._id,
    slug: `offer-artist-${suffix}`,
    displayName: "Meera Live",
    primaryCategory: "music-and-bands",
    city: "Mumbai",
    status: "published",
  });
  const bookingVersion = options.bookingVersion ?? 1;
  const booking = await BookingModel.create({
    artistId: artist._id,
    clientId: client._id,
    status: "proposal_received",
    eventDate: EVENT_DATE,
    eventTime: EVENT_TIME,
    eventStartsAt: new Date("2099-01-15T12:30:00.000Z"),
    city: "Mumbai",
    agreedPaise: 200_000,
    feeSnapshot: computeBookingFees(200_000),
    version: bookingVersion,
  });
  const conversation = options.withConversation === false
    ? null
    : await ConversationModel.create({
      participants: [artist._id, client._id],
      context: { type: "booking", refId: booking._id },
    });
  const offerVersion = options.offerVersion ?? 1;
  const offer = await OfferModel.create({
    bookingId: booking._id,
    bookingVersion,
    version: offerVersion,
    fromRole: options.offerRole ?? "artist",
    amountPaise: 200_000,
    message: "Live music set",
    status: offerVersion < 5 ? "pending" : "pending",
    expiresAt: options.offerExpiry ?? new Date(Date.now() + 24 * 60 * 60 * 1_000),
  });

  return {
    artist,
    client,
    profile,
    booking,
    conversation,
    offer,
    artistHeaders: fakeAuth.authenticate(artist.clerkUserId),
    clientHeaders: fakeAuth.authenticate(client.clerkUserId),
  };
}

function actor(user: { _id: Types.ObjectId; clerkUserId: string }, role: "artist" | "client"): AuthenticatedUser {
  return {
    id: String(user._id),
    clerkUserId: user.clerkUserId,
    roles: [role],
    activeRole: role,
    status: "active",
    isAdmin: false,
  };
}

describe("offer negotiation actions", () => {
  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-proposal-tests" });
    await Promise.all(indexModels.map((model) => model.init()));
  }, 120_000);

  beforeEach(async () => {
    await clearCollections();
    sequence = 0;
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await replicaSet.stop();
  });

  it("requires authentication and rejects a foreign user's offer access", async () => {
    const scenario = await setupScenario();
    const unauthenticated = await request(app).post("/api/rpc").send({
      action: "acceptOffer",
      input: { offerId: String(scenario.offer._id), version: 1 },
    });
    expect(unauthenticated.status).toBe(401);

    const stranger = await seedUser({ clerkUserId: "offer-stranger", roles: ["client"] });
    const strangerHeaders = fakeAuth.authenticate(stranger.clerkUserId);
    const response = await rpc(strangerHeaders, "acceptOffer", {
      offerId: String(scenario.offer._id),
      version: 1,
    });
    expect(response.body.error.code).toBe("forbidden");
  });

  it.each([
    ["under ₹1", 99],
    ["fractional paise", 1_000.5],
    ["over ₹1 crore", 1_000_000_001],
  ])("rejects offer amounts that are %s", async (_label, amountPaise) => {
    const scenario = await setupScenario();
    const response = await rpc(scenario.artistHeaders, "sendOffer", {
      conversationId: String(scenario.conversation!._id),
      amountPaise,
      message: "Counter-offer",
      validityHours: 24,
    });
    expect(response.body.error.code).toBe("invalid_input");
    expect(await OfferModel.countDocuments()).toBe(1);
  });

  it("appends a counter-offer and supersedes the prior pending version", async () => {
    const scenario = await setupScenario();
    const response = await rpc(scenario.clientHeaders, "sendOffer", {
      conversationId: String(scenario.conversation!._id),
      amountPaise: 250_000,
      message: "Could we meet at this price?",
      validityHours: 48,
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const offers = await OfferModel.find({ bookingId: scenario.booking._id }).sort({ version: 1 }).lean();
    expect(offers.map(({ version, status }) => [version, status])).toEqual([
      [1, "superseded"],
      [2, "pending"],
    ]);
    expect(offers[1]?.bookingVersion).toBe(2);
    expect(offers[1]?.expiresAt.valueOf()).toBeGreaterThan(Date.now() + 47 * 60 * 60 * 1_000);
    expect((await BookingModel.findById(scenario.booking._id).lean())?.status).toBe("negotiating");
  });

  it("accepts only the latest exact version from the counterparty and stores an immutable fee snapshot", async () => {
    const scenario = await setupScenario();
    const stale = await rpc(scenario.clientHeaders, "acceptOffer", {
      offerId: String(scenario.offer._id),
      version: 2,
    });
    expect(stale.body.error.code).toBe("stale_proposal");

    const ownOffer = await rpc(scenario.artistHeaders, "acceptOffer", {
      offerId: String(scenario.offer._id),
      version: 1,
    });
    expect(ownOffer.body.error.code).toBe("own_proposal");

    const accepted = await rpc(scenario.clientHeaders, "acceptOffer", {
      offerId: String(scenario.offer._id),
      version: 1,
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body.data).toBe(String(scenario.booking._id));
    const [booking, offer, blocks, messages, notifications] = await Promise.all([
      BookingModel.findById(scenario.booking._id).lean(),
      OfferModel.findById(scenario.offer._id).lean(),
      BlockedDateModel.find({ bookingId: scenario.booking._id }).lean(),
      MessageModel.find({ conversationId: scenario.conversation!._id }).lean(),
      NotificationModel.find({ dedupeKey: `booking:${String(scenario.booking._id)}:offer-accepted` }).lean(),
    ]);
    expect(booking).toMatchObject({
      status: "awaiting_payment",
      agreedPaise: 200_000,
      feeSnapshot: computeBookingFees(200_000),
    });
    expect(booking?.awaitingPaymentUntil?.valueOf()).toBeGreaterThan(Date.now());
    expect(offer?.status).toBe("accepted");
    expect(blocks).toMatchObject([{ reason: "hold", date: EVENT_DATE }]);
    expect(messages.some((message) => message.system && message.body.includes("was accepted"))).toBe(true);
    expect(notifications).toHaveLength(2);
    expect(booking?.feeSnapshot).toEqual(computeBookingFees(offer!.amountPaise));

    await rpc(scenario.clientHeaders, "transitionBooking", {
      bookingId: String(scenario.booking._id),
      to: "cancelled",
      reason: "Plans changed.",
    });
    expect((await BookingModel.findById(scenario.booking._id).lean())?.feeSnapshot).toEqual(booking?.feeSnapshot);
  });

  it("rejects acceptance after the booking's optimistic version changes", async () => {
    const scenario = await setupScenario();
    await BookingModel.updateOne({ _id: scenario.booking._id }, { $inc: { version: 1 } });
    const response = await rpc(scenario.clientHeaders, "acceptOffer", {
      offerId: String(scenario.offer._id),
      version: 1,
    });
    expect(response.body.error.code).toBe("stale_proposal");
    expect((await OfferModel.findById(scenario.offer._id).lean())?.status).toBe("pending");
    expect(await BlockedDateModel.countDocuments({ bookingId: scenario.booking._id })).toBe(0);
  });

  it("commits an expired status at the exact expiry boundary without accepting the offer", async () => {
    const expiresAt = new Date(Date.now() + 10_000);
    const scenario = await setupScenario({ offerExpiry: expiresAt });
    await expect(acceptOffer(
      actor(scenario.client, "client"),
      { offerId: String(scenario.offer._id), version: 1 },
      expiresAt,
    )).rejects.toMatchObject({ code: "expired" });
    expect((await OfferModel.findById(scenario.offer._id).lean())?.status).toBe("expired");
    expect((await BookingModel.findById(scenario.booking._id).lean())?.status).toBe("proposal_received");
    expect(await BlockedDateModel.countDocuments({ bookingId: scenario.booking._id })).toBe(0);
  });

  it("rechecks date availability and leaves all state unchanged when acceptance is blocked", async () => {
    const scenario = await setupScenario();
    await BlockedDateModel.create({
      artistId: scenario.profile._id,
      date: EVENT_DATE,
      reason: "manual",
    });
    const response = await rpc(scenario.clientHeaders, "acceptOffer", {
      offerId: String(scenario.offer._id),
      version: 1,
    });
    expect(response.body.error.code).toBe("conflict");
    expect((await OfferModel.findById(scenario.offer._id).lean())?.status).toBe("pending");
    expect((await BookingModel.findById(scenario.booking._id).lean())?.status).toBe("proposal_received");
    expect(await BlockedDateModel.countDocuments({ bookingId: scenario.booking._id })).toBe(0);
    expect(await NotificationModel.countDocuments()).toBe(0);
  });

  it("does not accept when another live booking has filled the artist's date", async () => {
    const scenario = await setupScenario();
    const anotherClient = await seedUser({
      clerkUserId: "offer-already-booked-client",
      roles: ["client"],
    });
    await BookingModel.create({
      artistId: scenario.artist._id,
      clientId: anotherClient._id,
      status: "confirmed",
      eventDate: EVENT_DATE,
      eventTime: EVENT_TIME,
      eventStartsAt: new Date("2099-01-15T12:30:00.000Z"),
      city: "Mumbai",
      agreedPaise: 100_000,
      feeSnapshot: computeBookingFees(100_000),
    });
    const response = await rpc(scenario.clientHeaders, "acceptOffer", {
      offerId: String(scenario.offer._id),
      version: 1,
    });
    expect(response.body.error.code).toBe("conflict");
    expect((await OfferModel.findById(scenario.offer._id).lean())?.status).toBe("pending");
    expect((await BookingModel.findById(scenario.booking._id).lean())?.status).toBe("proposal_received");
  });

  it("rolls back offer, booking, and fee writes if a later transaction step fails", async () => {
    const scenario = await setupScenario();
    const createBlock = vi.spyOn(BlockedDateModel, "create").mockRejectedValue(new Error("hold insertion failed"));
    try {
      const response = await rpc(scenario.clientHeaders, "acceptOffer", {
        offerId: String(scenario.offer._id),
        version: 1,
      });
      expect(response.status).toBe(500);
      expect((await OfferModel.findById(scenario.offer._id).lean())?.status).toBe("pending");
      expect((await BookingModel.findById(scenario.booking._id).lean())?.status).toBe("proposal_received");
      expect((await BookingModel.findById(scenario.booking._id).lean())?.feeSnapshot).toEqual(computeBookingFees(200_000));
      expect(await MessageModel.countDocuments()).toBe(0);
      expect(await NotificationModel.countDocuments()).toBe(0);
    } finally {
      createBlock.mockRestore();
    }
  });

  it("allows exactly one winner when two requests accept the same offer concurrently", async () => {
    const scenario = await setupScenario();
    const outcomes = await Promise.all([
      rpc(scenario.clientHeaders, "acceptOffer", { offerId: String(scenario.offer._id), version: 1 }),
      rpc(scenario.clientHeaders, "acceptOffer", { offerId: String(scenario.offer._id), version: 1 }),
    ]);
    expect(outcomes.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await OfferModel.countDocuments({ bookingId: scenario.booking._id, status: "accepted" })).toBe(1);
    expect(await BlockedDateModel.countDocuments({ bookingId: scenario.booking._id, reason: "hold" })).toBe(1);
  });

  it("serializes concurrent accepts for different bookings on the same artist date", async () => {
    const first = await setupScenario();
    const secondClient = await seedUser({
      clerkUserId: "offer-second-client",
      name: "Second Client",
      roles: ["client"],
    });
    const secondBooking = await BookingModel.create({
      artistId: first.artist._id,
      clientId: secondClient._id,
      status: "proposal_received",
      eventDate: EVENT_DATE,
      eventTime: EVENT_TIME,
      eventStartsAt: new Date("2099-01-15T12:30:00.000Z"),
      city: "Mumbai",
      agreedPaise: 200_000,
      feeSnapshot: computeBookingFees(200_000),
    });
    const secondConversation = await ConversationModel.create({
      participants: [first.artist._id, secondClient._id],
      context: { type: "booking", refId: secondBooking._id },
    });
    const secondOffer = await OfferModel.create({
      bookingId: secondBooking._id,
      bookingVersion: 1,
      version: 1,
      fromRole: "artist",
      amountPaise: 200_000,
      status: "pending",
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1_000),
    });
    const secondHeaders = fakeAuth.authenticate(secondClient.clerkUserId);

    const outcomes = await Promise.all([
      rpc(first.clientHeaders, "acceptOffer", { offerId: String(first.offer._id), version: 1 }),
      rpc(secondHeaders, "acceptOffer", { offerId: String(secondOffer._id), version: 1 }),
    ]);
    expect(outcomes.map((response) => response.status).sort()).toEqual([200, 409]);
    expect(await BlockedDateModel.countDocuments({ artistId: first.profile._id, date: EVENT_DATE, reason: "hold" })).toBe(1);
    expect(await OfferModel.countDocuments({ status: "accepted" })).toBe(1);
    expect(await ConversationModel.countDocuments({ _id: secondConversation._id })).toBe(1);
  });

  it("prevents a sixth version and prevents withdrawing the fifth", async () => {
    const scenario = await setupScenario({ offerVersion: 5, bookingVersion: 5 });
    const send = await rpc(scenario.clientHeaders, "sendOffer", {
      conversationId: String(scenario.conversation!._id),
      amountPaise: 250_000,
      message: "One more counter.",
      validityHours: 24,
    });
    expect(send.body.error.code, JSON.stringify(send.body)).toBe("invalid_transition");

    const withdraw = await rpc(scenario.artistHeaders, "withdrawOffer", {
      offerId: String(scenario.offer._id),
    });
    expect(withdraw.body.error.code).toBe("invalid_transition");
    expect((await OfferModel.findById(scenario.offer._id).lean())?.status).toBe("pending");
  });

  it("declines the exact pending offer without accepting or creating a hold", async () => {
    const scenario = await setupScenario({ offerRole: "client" });
    const response = await rpc(scenario.artistHeaders, "declineOffer", {
      offerId: String(scenario.offer._id),
      version: 1,
      reason: "The date doesn't work for me.",
    });
    expect(response.status).toBe(200);
    expect((await OfferModel.findById(scenario.offer._id).lean())?.status).toBe("declined");
    expect((await BookingModel.findById(scenario.booking._id).lean())?.status).toBe("negotiating");
    expect(await BlockedDateModel.countDocuments({ bookingId: scenario.booking._id })).toBe(0);
  });
});

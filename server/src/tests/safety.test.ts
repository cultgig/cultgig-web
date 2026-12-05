import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { indexModels } from "../models";
import {
  ApplicationModel,
  ArtistProfileModel,
  BlockModel,
  ConversationModel,
  GigModel,
  InquiryModel,
  MessageModel,
  OfferModel,
  ReportModel,
} from "../models/Marketplace";
import { UserModel } from "../models/User";
import { setNotificationEmailAutoDispatchForTests } from "../modules/notifications";
import { resetRpcRateLimitsForTests } from "../rpc/router";
import { HOUR, seedBooking, seedConversation, seedPair, type Pair } from "./bookingFixtures";
import { clearCollections, createFakeAuthSession } from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });
const NOTE = "I played a similar rooftop wedding last winter and can bring my own PA.";
let replicaSet: MongoMemoryReplSet;

type Headers = { Authorization: string };
const rpc = (headers: Headers, action: string, input: unknown) => request(app).post("/api/rpc").set(headers).send({ action, input });
const signIn = (user: { clerkUserId: string }) => fakeAuth.authenticate(user.clerkUserId);

const inquiry = (pair: Pair) => ({
  artistProfileId: String(pair.profile._id),
  inquiry: { eventTitle: "Party", eventType: "Wedding", eventDate: "2099-01-15", city: "Mumbai" },
  message: "Are you free to play on this date?",
});

async function scenario() {
  const pair = await seedPair();
  const booking = await seedBooking(pair, "negotiating", new Date(Date.now() + 72 * HOUR));
  const conversation = await seedConversation(pair, booking._id);
  return { pair, booking, conversationId: String(conversation._id), artist: signIn(pair.artist), client: signIn(pair.client) };
}

const gigFor = (clientId: Types.ObjectId, title = "Wedding set") => GigModel.create({
  clientId, title, category: "music-and-bands", description: "A live set.", city: "Mumbai", venueType: "indoor",
  eventDate: "2099-01-15", startTime: "18:00", durationHours: 3, budgetMinPaise: 500_000, budgetMaxPaise: 900_000,
  status: "open", expiresAt: new Date(Date.now() + 24 * HOUR),
});

const age = (userId: Types.ObjectId, hours: number) =>
  UserModel.collection.updateOne({ _id: userId }, { $set: { createdAt: new Date(Date.now() - hours * HOUR) } });

beforeAll(async () => {
  setNotificationEmailAutoDispatchForTests(true);
  replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-safety-tests" });
  await Promise.all(indexModels.map((model) => model.init()));
}, 120_000);
beforeEach(async () => {
  resetRpcRateLimitsForTests();
  await clearCollections();
});
afterAll(async () => {
  await mongoose.disconnect();
  await replicaSet.stop();
});

describe("blockUser", () => {
  it("makes the conversation read-only for the blocked client only, without saying why", async () => {
    const { pair, booking, conversationId, artist, client } = await scenario();
    const offer = await OfferModel.create({ bookingId: booking._id, version: 1, fromRole: "artist", amountPaise: 200_000, status: "pending", expiresAt: new Date(Date.now() + 24 * HOUR) });
    expect((await rpc(artist, "blockUser", { userId: String(pair.client._id) })).status).toBe(200);
    expect((await rpc(artist, "blockUser", { userId: pair.client.clerkUserId })).status).toBe(200);
    expect(await BlockModel.countDocuments()).toBe(1);

    for (const [action, input] of [
      ["sendMessage", { conversationId, body: "Hello?" }],
      ["sendOffer", { conversationId, amountPaise: 100_000, message: "My offer", validityHours: 24 }],
      ["acceptOffer", { offerId: String(offer._id), version: 1 }],
      ["declineOffer", { offerId: String(offer._id), version: 1 }],
    ] as const) {
      const response = await rpc(client, action, input);
      expect(response.status, `${action}: ${JSON.stringify(response.body)}`).toBe(403);
      expect(response.body.error.message).toBe("This conversation is read-only.");
    }
    expect(await MessageModel.countDocuments()).toBe(0);
    expect((await OfferModel.findById(offer._id).lean())!.status).toBe("pending");

    // Reading still works, and the artist can still write.
    expect((await rpc(client, "getMessages", { conversationId })).status).toBe(200);
    expect((await rpc(artist, "sendMessage", { conversationId, body: "Closing this out." })).status).toBe(200);
  });

  it("refuses new inquiries exactly as an unlisted artist would", async () => {
    const { pair, artist, client } = await scenario();
    await rpc(artist, "blockUser", { userId: String(pair.client._id) });
    const blocked = await rpc(client, "createInquiry", inquiry(pair));
    await ArtistProfileModel.updateOne({ _id: pair.profile._id }, { $set: { status: "draft" } });
    await BlockModel.deleteMany({});
    const unlisted = await rpc(client, "createInquiry", inquiry(pair));
    expect(blocked.status).toBe(404);
    expect(blocked.body.error).toEqual(unlisted.body.error);
    expect(await InquiryModel.countDocuments()).toBe(0);
  });

  it("stays private from the blocked person", async () => {
    const { pair, artist, client } = await scenario();
    await rpc(artist, "blockUser", { userId: String(pair.client._id) });
    for (const [action, input] of [
      ["listConversations", {}],
      ["snapshot", { role: "client" }],
      ["exportMyData", {}],
      ["listNotifications", {}],
    ] as const) {
      const response = await rpc(client, action, input);
      expect(response.status, action).toBe(200);
      expect(JSON.stringify(response.body), action).not.toMatch(/blocked(By|Id)|blockerId/);
    }
  });

  it("is for artists, and only about someone they've been in touch with", async () => {
    const { pair, client } = await scenario();
    expect((await rpc(client, "blockUser", { userId: String(pair.artist._id) })).status).toBe(403);
    const stranger = await seedPair();
    expect((await rpc(signIn(stranger.artist), "blockUser", { userId: String(pair.client._id) })).status).toBe(404);
    expect(await BlockModel.countDocuments()).toBe(0);
  });
});

describe("report", () => {
  const report = (targetType: string, targetId: unknown) => ({ targetType, targetId: String(targetId), reason: "Spam or scam", details: "" });

  it("creates a staff report for each kind of target, once while it is open", async () => {
    const { pair, conversationId, client } = await scenario();
    const gig = await gigFor((await seedPair()).client._id);
    const message = await MessageModel.create({ conversationId, senderId: pair.artist._id, body: "Pay me outside the app" });
    const other = await seedPair();
    for (const [type, id] of [["profile", other.profile._id], ["gig", gig._id], ["message", message._id], ["user", pair.artist._id]] as const) {
      expect((await rpc(client, "report", report(type, id))).status, type).toBe(200);
      expect((await rpc(client, "report", report(type, id))).status, type).toBe(200);
    }
    expect((await ReportModel.find().sort({ _id: 1 }).lean()).map((row) => row.targetType)).toEqual(["artist_profile", "gig", "message", "user"]);
  });

  it("allows 10 a day and refuses the 11th", async () => {
    const { client } = await scenario();
    const owner = (await seedPair()).client._id;
    const gigs = await Promise.all(Array.from({ length: 11 }, (_, index) => gigFor(owner, `Gig ${index}`)));
    for (const gig of gigs.slice(0, 10)) expect((await rpc(client, "report", report("gig", gig._id))).status).toBe(200);
    const eleventh = await rpc(client, "report", report("gig", gigs[10]!._id));
    expect(eleventh.status).toBe(429);
    expect(await ReportModel.countDocuments()).toBe(10);
  });

  it("won't accept a system reason, one's own things or a message from someone else's chat", async () => {
    const { pair, conversationId, artist } = await scenario();
    const mine = await MessageModel.create({ conversationId, senderId: pair.artist._id, body: "My own message" });
    expect((await rpc(artist, "report", { ...report("user", pair.client._id), reason: "tattoo_hygiene_review" })).status).toBe(400);
    expect((await rpc(artist, "report", report("profile", pair.profile._id))).status).toBe(404);
    expect((await rpc(artist, "report", report("message", mine._id))).status).toBe(404);
    expect((await rpc(signIn((await seedPair()).client), "report", report("message", mine._id))).status).toBe(404);
    expect(await ReportModel.countDocuments()).toBe(0);
  });
});

describe("spam throttles", () => {
  const apply = (headers: Headers, gigId: unknown, coverNote: string) =>
    rpc(headers, "applyToGig", { gigId: String(gigId), coverNote, quotePaise: 500_000 });
  const gigs = async (count: number) => {
    const owner = (await seedPair()).client._id;
    return Promise.all(Array.from({ length: count }, (_, index) => gigFor(owner, `Gig ${index}`)));
  };

  it("limits an account under 24 hours old to 5 applications a day", async () => {
    const pair = await seedPair();
    const headers = signIn(pair.artist);
    const list = await gigs(6);
    for (const [index, gig] of list.slice(0, 5).entries()) {
      expect((await apply(headers, gig._id, `${NOTE} Version ${index}.`)).status).toBe(200);
    }
    const sixth = await apply(headers, list[5]!._id, `${NOTE} Version 5.`);
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.message).toContain("5 applications a day while your account is less than a day old");

    await age(pair.artist._id, 25);
    expect((await apply(headers, list[5]!._id, `${NOTE} Version 5.`)).status).toBe(200);
  }, 60_000);

  it("refuses the same note to a fourth gig and flags it once", async () => {
    const pair = await seedPair();
    await age(pair.artist._id, 48);
    const headers = signIn(pair.artist);
    const list = await gigs(5);
    for (const gig of list.slice(0, 3)) expect((await apply(headers, gig._id, NOTE)).status).toBe(200);
    // Changing only case, spacing and punctuation doesn't make it a new note.
    expect((await apply(headers, list[3]!._id, `  ${NOTE.toUpperCase()}!!`)).status).toBe(429);
    expect((await apply(headers, list[4]!._id, NOTE)).status).toBe(429);
    expect(await ApplicationModel.countDocuments()).toBe(3);
    expect(await ReportModel.find({ reason: "spam_identical_applications" }).lean()).toHaveLength(1);
    expect((await apply(headers, list[3]!._id, "A note written for this particular gig and venue.")).status).toBe(200);
    // The flag is for staff: it isn't part of the artist's own data.
    expect(JSON.stringify((await rpc(headers, "exportMyData", {})).body)).not.toContain("spam_identical_applications");
  }, 60_000);
});

describe("suspended users", () => {
  it("are refused every action, including with bad input, and are hidden from the public", async () => {
    const { pair, artist, client } = await scenario();
    await UserModel.updateOne({ _id: pair.artist._id }, { $set: { status: "suspended" } });
    const { actionRegistry } = await import("../rpc/registry");
    let fresh = createApp({ authDependencies: fakeAuth.authDependencies });
    for (const [index, action] of Object.keys(actionRegistry).entries()) {
      resetRpcRateLimitsForTests();
      // A new app now and then, so the per-address limit isn't what refuses.
      if (index % 100 === 0) fresh = createApp({ authDependencies: fakeAuth.authDependencies });
      const response = await request(fresh).post("/api/rpc").set(artist).send({ action, input: {} });
      expect(response.status, `${action}: ${JSON.stringify(response.body)}`).toBe(403);
    }
    expect((await request(app).post("/api/media/sign").set(artist).send({ purpose: "avatar", bytes: 10, mime: "image/png" })).status).toBe(403);
    expect((await request(app).post("/payments/verify").set(artist).send({ orderId: "o", paymentId: "p", signature: "s" })).status).toBe(403);

    const slug = pair.profile.slug;
    expect((await rpc(client, "getPublicArtist", { slug })).status).toBe(404);
    expect((await rpc(client, "getPublicAvailability", { slug, from: "2099-01-01", to: "2099-01-31" })).status).toBe(404);
    expect((await rpc(client, "createInquiry", inquiry(pair))).status).toBe(404);
    expect(JSON.stringify((await rpc(client, "snapshot", { role: "client" })).body.data.artists)).not.toContain(slug);
    expect(await ConversationModel.countDocuments()).toBe(1);
  }, 60_000);
});

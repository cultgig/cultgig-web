import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { indexModels } from "../models";
import {
  ApplicationModel,
  BookingModel,
  ConversationModel,
  GigModel,
  InquiryModel,
  MessageModel,
  MessageOriginalModel,
  OfferModel,
  PayoutMethodModel,
  ReviewModel,
} from "../models/Marketplace";
import { UserModel } from "../models/User";
import { invalidateDashboard } from "../modules/dashboard/cache";
import { notify, setNotificationEmailAutoDispatchForTests } from "../modules/notifications";
import { HOUR, seedBooking, seedConversation, seedPair, type Pair } from "./bookingFixtures";
import { clearCollections, createFakeAuthSession } from "./helpers";

const fakeAuth = createFakeAuthSession();
const deleted: string[] = fakeAuth.deletedClerkUsers;
const app = createApp({ authDependencies: fakeAuth.authDependencies });
let replicaSet: MongoMemoryReplSet;

const rpc = (clerkUserId: string, action: string, input: unknown = {}) =>
  request(app).post("/api/rpc").set(fakeAuth.authenticate(clerkUserId)).send({ action, input });

const dashboard = async (pair: Pair) => {
  const response = await rpc(pair.artist.clerkUserId, "getArtistDashboard");
  expect(response.status).toBe(200);
  return response.body.data;
};

const clientDashboard = async (pair: Pair) => {
  const response = await rpc(pair.client.clerkUserId, "getClientDashboard");
  expect(response.status).toBe(200);
  return response.body.data;
};

const soon = (hours: number) => new Date(Date.now() + hours * HOUR);

describe("dashboard and account", () => {
  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-dashboard" });
    await Promise.all(indexModels.map((model) => model.init()));
    setNotificationEmailAutoDispatchForTests(true);
  }, 120_000);
  beforeEach(clearCollections);
  afterAll(async () => {
    setNotificationEmailAutoDispatchForTests(false);
    await mongoose.disconnect();
    await replicaSet.stop();
  });

  it("stays bounded however much there is, and shows only the caller's work", async () => {
    const pair = await seedPair();
    const other = await seedPair();
    for (let index = 0; index < 8; index += 1) {
      await seedBooking(pair, "awaiting_payment", soon(100 + index), { awaitingPaymentUntil: soon(10 + index) });
      await seedBooking(pair, "confirmed", soon(200 + index));
      const offered = await seedBooking(pair, "negotiating", soon(300 + index));
      await OfferModel.create({ bookingId: offered._id, bookingVersion: 1, version: 1, fromRole: "client", amountPaise: 200_000, status: "pending", expiresAt: soon(20 + index) });
      await ReviewModel.create({ bookingId: offered._id, artistId: pair.artist._id, clientId: pair.client._id, rating: 5, text: "Great" });
      await GigModel.create({
        clientId: pair.client._id, title: `Gig ${index}`, category: "music-and-bands", description: "A live set for a family function.",
        city: "Mumbai", venueType: "indoor", eventDate: soon(24 * 30).toISOString().slice(0, 10), startTime: "18:00", durationHours: 2,
        budgetMinPaise: 100_000, budgetMaxPaise: 200_000, status: "open", expiresAt: soon(24 * 10),
      });
    }
    await seedBooking(other, "confirmed", soon(5));

    const data = await dashboard(pair);
    const kinds = data.nextActions.map((action: { kind: string }) => action.kind);
    expect(kinds.filter((kind: string) => kind === "offer")).toHaveLength(3);
    expect(kinds.filter((kind: string) => kind === "payment_wait")).toHaveLength(3);
    expect(kinds.slice(0, 6)).toEqual(["offer", "offer", "offer", "payment_wait", "payment_wait", "payment_wait"]);
    expect(kinds).toContain("profile");
    expect(data.nextActions.length).toBeLessThanOrEqual(21);
    expect(data.upcoming).toHaveLength(3);
    expect(data.gigs).toHaveLength(3);
    expect(data.reviews.latest).toHaveLength(3);
    expect(data.counts.activeBookings).toBe(16);
    expect(JSON.stringify(data)).not.toContain(other.client.email);
    expect(JSON.stringify(data)).not.toContain(pair.client.email);
    expect((await dashboard(other)).counts.activeBookings).toBe(1);

    expect((await rpc(pair.client.clerkUserId, "getArtistDashboard")).status).toBe(403);
    expect((await request(app).post("/api/rpc").send({ action: "getArtistDashboard", input: {} })).status).toBe(401);
  });

  it("serves the cached copy until a write or a notification", async () => {
    const pair = await seedPair();
    invalidateDashboard(String(pair.artist._id));
    expect((await dashboard(pair)).counts.activeBookings).toBe(0);

    // Changed behind the cache's back.
    await seedBooking(pair, "confirmed", soon(100));
    expect((await dashboard(pair)).counts.activeBookings).toBe(0);

    expect((await rpc(pair.artist.clerkUserId, "setContactPhone", { phone: "+919876543210" })).status).toBe(200);
    expect((await dashboard(pair)).counts.activeBookings).toBe(1);

    await seedBooking(pair, "confirmed", soon(101));
    await notify({ userId: String(pair.artist._id), type: "review_received", title: "New", body: "Something changed." });
    expect((await dashboard(pair)).counts.activeBookings).toBe(2);
  });

  it("returns a bounded, role-scoped client dashboard with prioritized actions and public recommendations", async () => {
    const pair = await seedPair();
    const other = await seedPair();
    const negotiatingArtist = await seedPair();
    await seedBooking(negotiatingArtist, "negotiating", soon(96));
    const negotiation = await seedBooking(pair, "negotiating", soon(48));
    const offer = await OfferModel.create({
      bookingId: negotiation._id,
      bookingVersion: negotiation.version,
      version: 1,
      fromRole: "artist",
      amountPaise: 250_000,
      status: "pending",
      expiresAt: soon(12),
    });
    const awaitingPayment = await seedBooking(pair, "awaiting_payment", soon(72), { awaitingPaymentUntil: soon(6) });
    const eventSoon = await seedBooking(pair, "confirmed", soon(24));
    const completion = await seedBooking(pair, "completion_pending", soon(-4), { completionDueAt: soon(68) });
    await seedBooking(pair, "completed", soon(-30), { completedAt: soon(-2) });
    const gigBase = {
      clientId: pair.client._id,
      category: "music-and-bands",
      description: "An evening performance for a family celebration.",
      city: "Mumbai",
      venueType: "indoor",
      eventDate: soon(24 * 20).toISOString().slice(0, 10),
      startTime: "18:00",
      durationHours: 2,
      budgetMinPaise: 100_000,
      budgetMaxPaise: 200_000,
    };
    await GigModel.create({ ...gigBase, title: "Complete this draft", status: "draft" });
    const expiringGig = await GigModel.create({
      ...gigBase,
      title: "This gig closes soon",
      status: "open",
      expiresAt: soon(48),
    });
    const conversation = await seedConversation(pair, eventSoon._id);
    await ConversationModel.updateOne(
      { _id: conversation._id },
      { $set: { [`unread.${String(pair.client._id)}`]: 2 } },
    );

    const data = await clientDashboard(pair);
    expect(data.nextActions.map((action: { kind: string }) => action.kind)).toEqual([
      "offer", "payment", "event", "completion", "review", "draft", "expiring", "messages",
    ]);
    expect(data.nextActions[0]).toMatchObject({
      id: `offer:${String(negotiation._id)}`,
      detail: expect.stringContaining("Expires"),
    });
    expect(data.nextActions[1].id).toBe(`payment:${String(awaitingPayment._id)}`);
    expect(data.nextActions[5].path).toMatch(/\/client\/gigs\/.+\/edit$/);
    expect(data.nextActions[6].path).toBe(`/client/gigs/${String(expiringGig._id)}`);
    expect(data.upcoming).toHaveLength(1);
    expect(data.counts.newApplicants).toBe(0);
    expect(data.recommended.map((artist: { id: string }) => artist.id)).not.toContain(String(pair.profile._id));
    expect(data.recommended.map((artist: { id: string }) => artist.id)).toContain(String(other.profile._id));
    expect(data.recommended.map((artist: { id: string }) => artist.id)).toContain(String(negotiatingArtist.profile._id));
    expect(data.nextActions.length).toBeLessThanOrEqual(24);
    expect(data.recentActivity.length).toBeLessThanOrEqual(5);
    expect(JSON.stringify(data)).not.toContain(pair.artist.email);
    expect(JSON.stringify(data)).not.toContain(pair.client.email);
    expect(data.recommended[0]).not.toHaveProperty("contactPhone");
    expect(data.recommended[0]).not.toHaveProperty("userId");

    expect((await rpc(pair.artist.clerkUserId, "getClientDashboard")).status).toBe(403);
    expect((await rpc(other.client.clerkUserId, "getClientDashboard")).status).toBe(200);
    expect((await request(app).post("/api/rpc").send({ action: "getClientDashboard", input: {} })).status).toBe(401);
    expect(offer.status).toBe("pending");
  });

  it("invalidates the client dashboard cache after a write", async () => {
    const pair = await seedPair();
    expect((await clientDashboard(pair)).nextActions).toHaveLength(0);

    await GigModel.create({
      clientId: pair.client._id,
      title: "A draft added outside the dashboard request",
      category: "music-and-bands",
      description: "An evening performance for a family celebration.",
      city: "Mumbai",
      venueType: "indoor",
      eventDate: soon(24 * 20).toISOString().slice(0, 10),
      startTime: "18:00",
      durationHours: 2,
      budgetMinPaise: 100_000,
      budgetMaxPaise: 200_000,
      status: "draft",
    });
    expect((await clientDashboard(pair)).nextActions).toHaveLength(0);

    expect((await rpc(pair.client.clerkUserId, "setContactPhone", { phone: "+919876543210" })).status).toBe(200);
    expect((await clientDashboard(pair)).nextActions.map((action: { kind: string }) => action.kind)).toContain("draft");
  });

  it("stores a contact phone in E.164 or not at all", async () => {
    const pair = await seedPair();
    const set = (phone?: string) => rpc(pair.client.clerkUserId, "setContactPhone", phone === undefined ? {} : { phone });
    expect((await set("98765 43210")).status).toBe(400);
    expect((await set("+91 98765-43210")).body.data.contactPhone).toBe("+919876543210");
    expect((await set()).body.data.contactPhone).toBe("");
    expect((await rpc(pair.client.clerkUserId, "updateAccount", { contactPhone: "+919876543210" })).status).toBe(400);
    expect((await rpc(pair.client.clerkUserId, "updateAccount", { name: "Riya S" })).status).toBe(200);
    expect(await UserModel.findById(pair.client._id).lean()).toMatchObject({ name: "Riya S", contactPhone: "" });
  });

  it("exports the caller's data and none of the other party's private fields", async () => {
    const pair = await seedPair();
    const stranger = await seedPair();
    await UserModel.updateOne(
      { _id: pair.client._id },
      {
        $set: {
          contactPhone: "+919000000001",
          city: "CLIENTCITY",
          clientProfile: { displayName: "Riya Client", city: "CLIENTCITY", quickAnswers: { c2: ["music-and-bands"] } },
        },
      },
    );
    await UserModel.updateOne({ _id: pair.artist._id }, { $set: { contactPhone: "+919000000002" } });
    const booking = await seedBooking(pair, "confirmed", soon(100), {
      cancelReason: "",
      statusHistory: [{ status: "confirmed", actorId: pair.client._id, actorRole: "client", note: "CLIENTNOTE", at: new Date() }],
    });
    await seedBooking(stranger, "confirmed", soon(100), { city: "STRANGERCITY" });
    const conversation = await seedConversation(pair, booking._id, true);
    const mine = await MessageModel.create({ conversationId: conversation._id, senderId: pair.artist._id, body: "MYMESSAGE" });
    const theirs = await MessageModel.create({ conversationId: conversation._id, senderId: pair.client._id, body: "CLIENTMESSAGE" });
    await MessageOriginalModel.create([{ messageId: mine._id, body: "MYTYPED" }, { messageId: theirs._id, body: "CLIENTTYPED" }]);
    await OfferModel.create({ bookingId: booking._id, bookingVersion: 1, version: 1, fromRole: "client", amountPaise: 200_000, message: "CLIENTOFFER", status: "accepted", expiresAt: soon(1) });
    await InquiryModel.create({
      artistId: pair.profile._id, clientId: pair.client._id, eventTitle: "Sangeet", eventType: "wedding", eventDate: "2027-01-10", city: "Mumbai",
      venue: "CLIENTVENUE", requirements: "CLIENTNEEDS", message: "CLIENTINQUIRY", status: "open", expiresAt: soon(48),
    });
    const clientGig = await GigModel.create({
      clientId: pair.client._id,
      title: "A private client gig",
      category: "music-and-bands",
      description: "A private gig description for the export.",
      city: "Mumbai",
      venueType: "indoor",
      eventDate: "2027-01-10",
      startTime: "18:00",
      durationHours: 2,
      budgetMinPaise: 100_000,
      budgetMaxPaise: 200_000,
      status: "open",
      expiresAt: soon(24 * 10),
    });
    await ApplicationModel.create({
      gigId: clientGig._id,
      artistId: stranger.profile._id,
      coverNote: "PRIVATE_APPLICANT_NOTE",
      quotePaise: 150_000,
      status: "submitted",
    });
    await ReviewModel.create({ bookingId: booking._id, artistId: pair.artist._id, clientId: pair.client._id, rating: 4, text: "Good set" });
    await PayoutMethodModel.create({ userId: pair.artist._id, kind: "upi", ciphertext: "SECRETCIPHER", iv: "SECRETIV", authTag: "SECRETTAG", masked: "••••@bank" });
    await notify({ userId: String(pair.artist._id), type: "review_received", title: "Message from Riya Client", body: "CLIENTPREVIEW" });

    const response = await rpc(pair.artist.clerkUserId, "exportMyData");
    expect(response.status).toBe(200);
    const data = response.body.data;
    const text = JSON.stringify(data);
    for (const own of ["MYMESSAGE", "MYTYPED", "+919000000002", pair.artist.email, "Good set", "Sangeet", "••••@bank"]) {
      expect(text, own).toContain(own);
    }
    for (const foreign of [
      "CLIENTMESSAGE", "CLIENTTYPED", "CLIENTOFFER", "CLIENTNOTE", "CLIENTVENUE", "CLIENTNEEDS", "CLIENTINQUIRY", "CLIENTPREVIEW", "CLIENTCITY",
      "STRANGERCITY", "SECRET", "+919000000001", "Riya Client", pair.client.email, String(pair.client._id), pair.client.clerkUserId, stranger.artist.email,
    ]) {
      expect(text, foreign).not.toContain(foreign);
    }
    expect(data.bookings).toMatchObject([{ myRole: "artist", payoutPaise: expect.any(Number) }]);
    expect(data.bookings[0]).not.toHaveProperty("clientTotalPaise");

    const clientData = (await rpc(pair.client.clerkUserId, "exportMyData")).body.data;
    expect(JSON.stringify(clientData)).toContain("CLIENTINQUIRY");
    expect(JSON.stringify(clientData)).not.toContain("MYTYPED");
    expect(clientData.bookings[0]).not.toHaveProperty("payoutPaise");
    expect(clientData.account.clientProfile).toBeDefined();
    expect(clientData.applicationsReceived).toMatchObject([{ gigId: String(clientGig._id), status: "submitted", quotePaise: 150_000 }]);
    expect(JSON.stringify(clientData)).not.toContain("PRIVATE_APPLICANT_NOTE");
    expect(await ConversationModel.countDocuments()).toBe(1);
  });

  it("closes and redacts client gigs on deletion without deleting another artist's application or reply", async () => {
    const pair = await seedPair();
    await UserModel.updateOne(
      { _id: pair.client._id },
      { $set: { clientProfile: { displayName: "Riya Client", city: "Mumbai", quickAnswers: { c2: ["music-and-bands"] } } } },
    );
    const gig = await GigModel.create({
      clientId: pair.client._id,
      title: "Riya's private event",
      category: "music-and-bands",
      description: "Personal event details that should be removed.",
      city: "Mumbai",
      venueType: "indoor",
      eventDate: "2027-01-10",
      startTime: "18:00",
      durationHours: 2,
      budgetMinPaise: 100_000,
      budgetMaxPaise: 200_000,
      status: "open",
      expiresAt: soon(24 * 10),
    });
    const application = await ApplicationModel.create({
      gigId: gig._id,
      artistId: pair.profile._id,
      coverNote: "Artist-owned application content",
      quotePaise: 150_000,
      status: "submitted",
    });
    await InquiryModel.create({
      artistId: pair.profile._id,
      clientId: pair.client._id,
      eventTitle: "Private inquiry",
      eventType: "wedding",
      eventDate: "2027-01-10",
      city: "Mumbai",
      message: "Remove my inquiry",
      status: "open",
      expiresAt: soon(48),
    });
    const booking = await seedBooking(pair, "completed", soon(-24));
    const review = await ReviewModel.create({
      bookingId: booking._id,
      artistId: pair.artist._id,
      clientId: pair.client._id,
      rating: 5,
      text: "Client-owned review text",
      artistReply: "Artist-owned reply",
    });

    expect((await rpc(pair.client.clerkUserId, "deleteAccount")).status).toBe(200);
    const [closedGig, retainedApplication, redactedReview, deletedClient] = await Promise.all([
      GigModel.findById(gig._id).lean().exec(),
      ApplicationModel.findById(application._id).lean().exec(),
      ReviewModel.findById(review._id).lean().exec(),
      UserModel.findById(pair.client._id).lean().exec(),
    ]);
    expect(closedGig).toMatchObject({ status: "closed", title: "Removed at client's request", description: "", city: "" });
    expect(retainedApplication).toMatchObject({ status: "declined", coverNote: "Artist-owned application content" });
    expect(redactedReview).toMatchObject({ text: "", artistReply: "Artist-owned reply" });
    expect(deletedClient?.clientProfile).toBeUndefined();
    expect(await InquiryModel.countDocuments({ clientId: pair.client._id })).toBe(0);
    expect(await BookingModel.findById(booking._id).lean()).not.toBeNull();
  });

  it("clears the phone and city when an account is deleted", async () => {
    const pair = await seedPair();
    await UserModel.updateOne({ _id: pair.client._id }, { $set: { contactPhone: "+919000000001", city: "Pune" } });
    expect((await rpc(pair.client.clerkUserId, "deleteAccount")).status).toBe(200);
    expect(await UserModel.findById(pair.client._id).lean()).toMatchObject({ status: "deleted", contactPhone: "", city: "", name: "", email: "" });
    expect(deleted).toContain(pair.client.clerkUserId);
  });
});

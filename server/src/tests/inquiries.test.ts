import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { expireInquiries } from "../modules/inquiries/actions";
import { indexModels } from "../models";
import {
  ArtistProfileModel,
  BlockedDateModel,
  BookingModel,
  ConversationModel,
  InquiryModel,
  InquiryQuotaModel,
  MessageModel,
  MessageOriginalModel,
  NotificationModel,
  OfferModel,
} from "../models/Marketplace";
import { clearCollections, createFakeAuthSession, seedUser, stopTestDatabase } from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });
const EVENT_DATE = "2099-01-15";
let replicaSet: MongoMemoryReplSet;
let sequence = 0;

const rpc = (headers: Record<string, string>, action: string, input: unknown) =>
  request(app).post("/api/rpc").set(headers).send({ action, input });

async function setupArtist() {
  const clerkUserId = `inquiry-artist-${++sequence}`;
  const user = await seedUser({ clerkUserId, roles: ["artist"], name: "Meera Artist" });
  const profile = await ArtistProfileModel.create({
    userId: user._id,
    slug: clerkUserId,
    displayName: "Meera Live",
    primaryCategory: "music-and-bands",
    city: "Mumbai",
    status: "published",
  });
  return { user, profile, headers: fakeAuth.authenticate(clerkUserId) };
}

async function setupClient() {
  const clerkUserId = `inquiry-client-${++sequence}`;
  const user = await seedUser({ clerkUserId, roles: ["client"], name: "Riya Client" });
  return { user, headers: fakeAuth.authenticate(clerkUserId) };
}

function inquiryInput(artistProfileId: string, overrides: Record<string, unknown> = {}) {
  return {
    artistProfileId,
    inquiry: {
      eventTitle: "Sangeet hosting",
      eventType: "Sangeet",
      eventDate: EVENT_DATE,
      eventTime: "19:00",
      city: "Mumbai",
      venue: "Garden venue",
      duration: "3 hours",
      requirements: "Bilingual host",
      estimatedBudgetInr: 20_000,
    },
    message: "Would you be available to host our sangeet?",
    ...overrides,
  };
}

describe("direct artist inquiries", () => {
  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-inquiry-tests" });
    await Promise.all(indexModels.map((model) => model.init()));
  }, 120_000);
  beforeEach(clearCollections);
  afterAll(async () => {
    await mongoose.disconnect();
    await replicaSet?.stop();
  });

  it("masks contact details, enforces one open inquiry per pair, and records the daily quota", async () => {
    const artist = await setupArtist();
    const client = await setupClient();
    const input = inquiryInput(String(artist.profile._id), {
      message: "Call me at 98765 43210 to discuss the sangeet.",
    });
    const created = await rpc(client.headers, "createInquiry", input);
    expect(created.status, JSON.stringify(created.body)).toBe(200);
    expect(await InquiryModel.countDocuments({ status: "open" })).toBe(1);
    expect(await ConversationModel.countDocuments()).toBe(1);
    expect(await MessageModel.findOne().lean()).toMatchObject({
      body: "[Contact details hidden until booking confirmation]",
      flags: { masked: true, reason: ["phone"] },
    });
    expect(await MessageOriginalModel.countDocuments()).toBe(1);
    expect(await InquiryQuotaModel.findOne().lean()).toMatchObject({ count: 1 });

    const duplicate = await rpc(client.headers, "createInquiry", input);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe("duplicate");
    expect(await InquiryModel.countDocuments()).toBe(1);
  });

  it("rejects dates the artist has blocked", async () => {
    const artist = await setupArtist();
    const client = await setupClient();
    await BlockedDateModel.create({ artistId: artist.profile._id, date: EVENT_DATE, reason: "manual" });
    const response = await rpc(client.headers, "createInquiry", inquiryInput(String(artist.profile._id)));
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("conflict");
    expect(await InquiryModel.countDocuments()).toBe(0);
  });

  it("caps a client at five inquiries per day", async () => {
    const client = await setupClient();
    const artists = await Promise.all(Array.from({ length: 6 }, () => setupArtist()));
    for (const artist of artists.slice(0, 5)) {
      const response = await rpc(client.headers, "createInquiry", inquiryInput(String(artist.profile._id)));
      expect(response.status, JSON.stringify(response.body)).toBe(200);
    }
    const sixth = await rpc(client.headers, "createInquiry", inquiryInput(String(artists[5]!.profile._id)));
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe("rate_limited");
    expect(await InquiryQuotaModel.findOne().lean()).toMatchObject({ count: 5 });
  }, 60_000);

  it("creates an offer booking, records first-reply stats, and moves the conversation context", async () => {
    const artist = await setupArtist();
    const client = await setupClient();
    const created = await rpc(client.headers, "createInquiry", inquiryInput(String(artist.profile._id)));
    const conversationId = created.body.data;
    const inquiry = await InquiryModel.findOne().lean();
    const response = await rpc(artist.headers, "respondToInquiry", {
      inquiryId: String(inquiry!._id),
      kind: "send_offer",
      amountPaise: 2_500_000,
      message: "I can host your event for this price.",
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(await InquiryModel.findById(inquiry!._id).lean()).toMatchObject({ status: "offer_sent" });
    expect(await BookingModel.findOne().lean()).toMatchObject({
      status: "proposal_received",
      agreedPaise: 2_500_000,
      eventDate: EVENT_DATE,
      eventStartsAt: new Date("2099-01-15T13:30:00.000Z"),
    });
    expect(await OfferModel.findOne().lean()).toMatchObject({ version: 1, fromRole: "artist", amountPaise: 2_500_000 });
    expect(await ConversationModel.findById(conversationId).lean()).toMatchObject({ context: { type: "booking" } });
    expect(await MessageModel.findOne({ conversationId, kind: "system" }).lean()).toMatchObject({
      body: expect.stringContaining("Artist sent an offer"),
    });
    expect((await ArtistProfileModel.findById(artist.profile._id).lean())!.responseStats).toMatchObject({
      medianReplyMinutes: expect.any(Number),
      recentReplyMinutes: [expect.any(Number)],
    });
    expect(response.body.data.bookingId).toBeTruthy();
  });

  it("requires a decline reason, prevents cross-artist responses, and stores the decline", async () => {
    const artist = await setupArtist();
    const otherArtist = await setupArtist();
    const client = await setupClient();
    await rpc(client.headers, "createInquiry", inquiryInput(String(artist.profile._id)));
    const inquiry = await InquiryModel.findOne().lean();

    const foreign = await rpc(otherArtist.headers, "respondToInquiry", {
      inquiryId: String(inquiry!._id),
      kind: "ask_question",
      message: "Could you share more about the venue?",
    });
    expect(foreign.status).toBe(404);

    const invalidReason = await rpc(artist.headers, "respondToInquiry", {
      inquiryId: String(inquiry!._id),
      kind: "decline",
      declineReason: "not-a-reason",
      message: "Thank you for reaching out.",
    });
    expect(invalidReason.status).toBe(400);

    const declined = await rpc(artist.headers, "respondToInquiry", {
      inquiryId: String(inquiry!._id),
      kind: "decline",
      declineReason: "date_unavailable",
      message: "Thank you for reaching out, but I am unavailable.",
    });
    expect(declined.status).toBe(200);
    expect(await InquiryModel.findById(inquiry!._id).lean()).toMatchObject({
      status: "declined",
      declineReason: "date_unavailable",
    });
  });

  it("expires inquiries and notifies the client", async () => {
    const artist = await setupArtist();
    const client = await setupClient();
    await rpc(client.headers, "createInquiry", inquiryInput(String(artist.profile._id)));
    const inquiry = await InquiryModel.findOne().lean();
    await InquiryModel.updateOne({ _id: inquiry!._id }, { $set: { expiresAt: new Date(Date.now() - 1_000) } });

    expect(await expireInquiries()).toBe(1);
    expect(await InquiryModel.findById(inquiry!._id).lean()).toMatchObject({ status: "expired" });
    expect(await NotificationModel.findOne({ userId: client.user._id, title: "Your inquiry expired" }).lean()).toBeTruthy();
  });

  it("lists a client's own inquiries with the artist's card, by role, and keeps others' private", async () => {
    const artist = await setupArtist();
    const other = await setupArtist();
    const client = await setupClient();
    const stranger = await setupClient();
    await rpc(client.headers, "createInquiry", inquiryInput(String(artist.profile._id)));
    await rpc(stranger.headers, "createInquiry", inquiryInput(String(other.profile._id)));

    const mine = await rpc(client.headers, "listMyInquiries", { as: "client" });
    expect(mine.status).toBe(200);
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0]).toMatchObject({ status: "open", eventTitle: "Sangeet hosting", artist: { id: String(artist.profile._id), displayName: "Meera Live" } });
    expect(mine.body.data[0].conversationId).toBeTruthy();
    const text = JSON.stringify(mine.body.data);
    expect(text).not.toContain("userId");
    expect(text).not.toContain(String(artist.user._id));

    // The same action still serves the artist their received inquiries.
    const received = await rpc(artist.headers, "listMyInquiries", {});
    expect(received.body.data).toHaveLength(1);
    expect(received.body.data[0].clientDisplayName).toBe("Riya");

    // A client account can't ask for the artist side.
    expect((await rpc(client.headers, "listMyInquiries", { as: "artist" })).status).toBe(403);
    expect((await rpc({}, "listMyInquiries", {})).status).toBe(401);
  });

  it("keeps the inquiry in the client's list once the artist's offer moves the conversation to a booking", async () => {
    const artist = await setupArtist();
    const client = await setupClient();
    await rpc(client.headers, "createInquiry", inquiryInput(String(artist.profile._id)));
    const inquiry = await InquiryModel.findOne().lean();
    const sent = await rpc(artist.headers, "respondToInquiry", { inquiryId: String(inquiry!._id), kind: "send_offer", amountPaise: 300_000, message: "Happy to host." });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const mine = await rpc(client.headers, "listMyInquiries", { as: "client" });
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0].status).toBe("offer_sent");
    const conversation = await ConversationModel.findById(mine.body.data[0].conversationId).lean();
    expect(conversation?.context.type).toBe("booking");
  });

  it("stores a budget range and refuses one that runs backwards", async () => {
    const artist = await setupArtist();
    const client = await setupClient();
    const backwards = inquiryInput(String(artist.profile._id));
    Object.assign(backwards.inquiry, { budgetMinInr: 50_000, estimatedBudgetInr: 20_000 });
    expect((await rpc(client.headers, "createInquiry", backwards)).status).toBe(400);
    const ok = inquiryInput(String(artist.profile._id));
    Object.assign(ok.inquiry, { budgetMinInr: 10_000, estimatedBudgetInr: 20_000 });
    expect((await rpc(client.headers, "createInquiry", ok)).status).toBe(200);
    expect(await InquiryModel.findOne().lean()).toMatchObject({ budgetMinPaise: 1_000_000, budgetPaise: 2_000_000 });
  });
});

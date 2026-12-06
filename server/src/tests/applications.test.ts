import { UserModel } from "../models/User";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { indexModels } from "../models";
import {
  ApplicationModel,
  ApplicationQuotaModel,
  ArtistProfileModel,
  BlockedDateModel,
  BookingModel,
  ConversationModel,
  GigModel,
  MessageModel,
  NotificationModel,
  OfferModel,
  ServiceModel,
} from "../models/Marketplace";
import { clearCollections, createFakeAuthSession, seedUser } from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });
const NOTE = "I played a similar rooftop wedding last winter and can bring my own PA.";
const EVENT_DATE = "2099-01-15"; // a Thursday, available under the default weekly rules

let replicaSet: MongoMemoryReplSet;
let sequence = 0;

const rpc = (headers: Record<string, string>, action: string, input: unknown) =>
  request(app).post("/api/rpc").set(headers).send({ action, input });

async function setupArtist(status: "published" | "draft" = "published") {
  const clerkUserId = `applicant-${++sequence}`;
  const user = await seedUser({ clerkUserId, roles: ["artist"], name: "Meera Artist" });
  const profile = await ArtistProfileModel.create({
    userId: user._id,
    slug: clerkUserId,
    displayName: "Meera Live",
    primaryCategory: "music-and-bands",
    city: "Mumbai",
    status,
  });
  return { user, profile, headers: fakeAuth.authenticate(clerkUserId) };
}

async function setupClient() {
  const clerkUserId = `client-${++sequence}`;
  const user = await seedUser({ clerkUserId, roles: ["client"], name: "Riya Client" });
  return { user, headers: fakeAuth.authenticate(clerkUserId) };
}

function createGig(clientId: mongoose.Types.ObjectId, overrides: Record<string, unknown> = {}) {
  return GigModel.create({
    clientId,
    title: "Wedding performance",
    category: "music-and-bands",
    description: "A live set for a private wedding celebration.",
    city: "Mumbai",
    venueType: "indoor",
    eventDate: EVENT_DATE,
    startTime: "18:00",
    durationHours: 3,
    budgetMinPaise: 500_000,
    budgetMaxPaise: 5_000_000,
    status: "open",
    expiresAt: new Date(Date.now() + 86_400_000),
    ...overrides,
  });
}

async function scenario() {
  const [artist, client] = [await setupArtist(), await setupClient()];
  const gig = await createGig(client.user._id);
  const input = { gigId: String(gig._id), coverNote: NOTE, quotePaise: 2_500_000 };
  return { artist, client, gig, input };
}

/** Everything an application writes. */
async function writtenCounts() {
  const [applications, bookings, offers, conversations, messages, notifications, quotas] = await Promise.all([
    ApplicationModel.countDocuments(),
    BookingModel.countDocuments(),
    OfferModel.countDocuments(),
    ConversationModel.countDocuments(),
    MessageModel.countDocuments(),
    NotificationModel.countDocuments(),
    ApplicationQuotaModel.find().lean().then((rows) => rows.reduce((total, row) => total + row.count, 0)),
  ]);
  return { applications, bookings, offers, conversations, messages, notifications, quotas };
}

const NOTHING = { applications: 0, bookings: 0, offers: 0, conversations: 0, messages: 0, notifications: 0, quotas: 0 };

describe("gig applications", () => {
  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-application-tests" });
    await Promise.all(indexModels.map((model) => model.init()));
  }, 120_000);
  beforeEach(clearCollections);
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await mongoose.disconnect();
    await replicaSet.stop();
  });

  it("creates the application, booking, offer, conversation, system message and notification", async () => {
    const { artist, client, gig, input } = await scenario();
    const before = Date.now();
    const response = await rpc(artist.headers, "applyToGig", input);

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(await writtenCounts()).toEqual({ applications: 1, bookings: 1, offers: 1, conversations: 1, messages: 1, notifications: 1, quotas: 1 });
    const booking = (await BookingModel.findOne().lean())!;
    expect(booking).toMatchObject({
      status: "proposal_received",
      agreedPaise: 2_500_000,
      feeSnapshot: { artistCommissionPaise: 250_000, artistPayoutPaise: 2_250_000 },
    });

    expect(String(booking.applicationId)).toBe(response.body.data.id);
    expect(booking.eventStartsAt.toISOString()).toBe("2099-01-15T12:30:00.000Z");
    const offer = (await OfferModel.findOne().lean())!;
    expect(offer).toMatchObject({ version: 1, fromRole: "artist", amountPaise: 2_500_000, status: "pending" });
    expect(offer.expiresAt.valueOf() - before).toBeGreaterThanOrEqual(72 * 3_600_000);
    expect(offer.expiresAt.valueOf() - Date.now()).toBeLessThanOrEqual(72 * 3_600_000);
    expect(await MessageModel.findOne().lean()).toMatchObject({ system: true, senderId: null });
    expect(await NotificationModel.findOne().lean()).toMatchObject({ userId: client.user._id, link: `/client/gigs/${String(gig._id)}` });

    // Both sides see the thread, with its offer and the gig as its subject.
    for (const [headers, role] of [[artist.headers, "artist"], [client.headers, "client"]] as const) {
      const snapshot = (await rpc(headers, "snapshot", { role })).body.data;
      expect(snapshot.conversations).toHaveLength(1);
      expect(snapshot.conversations[0]).toMatchObject({
        subject: "Wedding performance",
        applicationId: response.body.data.id,
        proposals: [{ version: 1, status: "pending", amountPaise: 2_500_000 }],
        messages: [{ senderRole: "system" }],
      });
      expect(snapshot.applications[0].conversationId).toBe(snapshot.conversations[0].id);
    }
  });

  it("moves an application into negotiation on the first client-authored message, not on thread open", async () => {
    const { artist, client, input } = await scenario();
    const applied = await rpc(artist.headers, "applyToGig", input);
    expect(applied.status).toBe(200);
    const applicationId = applied.body.data.id as string;
    const conversationId = applied.body.data.conversationId as string;

    const opened = await rpc(client.headers, "openApplicationConversation", { applicationId });
    expect(opened.status).toBe(200);
    expect(opened.body.data).toBe(conversationId);
    expect((await ApplicationModel.findById(applicationId).lean().exec())?.status).toBe("submitted");

    const message = await rpc(client.headers, "sendMessage", {
      conversationId,
      body: "Thanks for applying. Could you share a revised quote?",
    });
    expect(message.status, JSON.stringify(message.body)).toBe(200);
    expect((await ApplicationModel.findById(applicationId).lean().exec())?.status).toBe("in_negotiation");
  });

  it("gives each gig its own conversation, even for the same client", async () => {
    const { artist, client, input } = await scenario();
    const second = await createGig(client.user._id, { title: "Reception performance" });
    expect((await rpc(artist.headers, "applyToGig", input)).status).toBe(200);
    expect((await rpc(artist.headers, "applyToGig", { ...input, gigId: String(second._id) })).status).toBe(200);
    expect(await ConversationModel.countDocuments()).toBe(2);
  });

  it("returns duplicate for a second application, including after a withdrawal", async () => {
    const { artist, input } = await scenario();
    const first = await rpc(artist.headers, "applyToGig", input);
    expect((await rpc(artist.headers, "applyToGig", input)).body.error.code).toBe("duplicate");
    await rpc(artist.headers, "withdrawApplication", { applicationId: first.body.data.id });
    expect((await rpc(artist.headers, "applyToGig", input)).body.error.code).toBe("duplicate");
    expect(await ApplicationModel.countDocuments()).toBe(1);
  });

  it("keeps one application when two requests race", async () => {
    const { artist, input } = await scenario();
    const results = await Promise.all([rpc(artist.headers, "applyToGig", input), rpc(artist.headers, "applyToGig", input)]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(results.find((result) => result.status === 409)!.body.error.code).toBe("duplicate");
    expect(await writtenCounts()).toMatchObject({ applications: 1, bookings: 1, conversations: 1, quotas: 1 });
  });

  it("rejects an application to the artist's own gig", async () => {
    const artist = await setupArtist();
    const gig = await createGig(artist.user._id);
    const response = await rpc(artist.headers, "applyToGig", { gigId: String(gig._id), coverNote: NOTE, quotePaise: 100_000 });
    expect(response.body.error.code).toBe("forbidden");
    expect(await writtenCounts()).toEqual(NOTHING);
  });

  it("requires a published profile", async () => {
    const artist = await setupArtist("draft");
    const client = await setupClient();
    const gig = await createGig(client.user._id);
    const response = await rpc(artist.headers, "applyToGig", { gigId: String(gig._id), coverNote: NOTE, quotePaise: 100_000 });
    expect(response.body.error.code).toBe("invalid_transition");
    expect(await writtenCounts()).toEqual(NOTHING);
  });

  it.each([
    ["expired", { expiresAt: new Date(Date.now() - 1_000) }, "expired"],
    ["paused", { status: "paused" }, "invalid_transition"],
    ["draft", { status: "draft" }, "not_found"],
  ])("rejects a gig that is %s", async (_label, overrides, code) => {
    const { artist, gig, input } = await scenario();
    await GigModel.updateOne({ _id: gig._id }, { $set: overrides });
    expect((await rpc(artist.headers, "applyToGig", input)).body.error.code).toBe(code);
    expect(await writtenCounts()).toEqual(NOTHING);
  });

  it("rejects contact details in the cover note with a friendly message", async () => {
    const { artist, input } = await scenario();
    for (const contact of ["Call 98765 43210.", "Mail me: meera@example.com", "See www.meeralive.in"]) {
      const response = await rpc(artist.headers, "applyToGig", { ...input, coverNote: `${NOTE} ${contact}` });
      expect(response.status, contact).toBe(400);
      expect(response.body.error.message).toBe("Please keep contact details out of your note — they unlock after the booking is confirmed");
    }
    expect(await writtenCounts()).toEqual(NOTHING);
  });

  it.each([
    ["a short note", { coverNote: "Too short." }],
    ["a long note", { coverNote: "a".repeat(801) }],
    ["a quote under ₹100", { quotePaise: 9_999 }],
    ["a quote over ₹1 crore", { quotePaise: 1_000_000_001 }],
    ["fractional paise", { quotePaise: 10_000.5 }],
  ])("rejects %s", async (_label, patch) => {
    const { artist, input } = await scenario();
    expect((await rpc(artist.headers, "applyToGig", { ...input, ...patch })).body.error.code).toBe("invalid_input");
    expect(await writtenCounts()).toEqual(NOTHING);
  });

  it("rejects a date the artist has blocked and a service that isn't theirs", async () => {
    const { artist, input } = await scenario();
    const other = await setupArtist();
    const service = await ServiceModel.create({
      artistId: other.profile._id,
      title: "Someone else's set",
      category: "music-and-bands",
      basePricePaise: 500_000,
      unit: "per_event",
    });
    expect((await rpc(artist.headers, "applyToGig", { ...input, serviceId: String(service._id) })).body.error.code).toBe("invalid_input");
    await BlockedDateModel.create({ artistId: artist.profile._id, date: EVENT_DATE, reason: "manual" });
    expect((await rpc(artist.headers, "applyToGig", input)).body.error.code).toBe("conflict");
    expect(await writtenCounts()).toEqual(NOTHING);
  });

  it("allows 15 applications a day and refuses the 16th", async () => {
    const { artist, client, input } = await scenario();
    // Accounts under a day old have a lower limit, and one note can't go to every gig.
    await UserModel.collection.updateOne({ _id: artist.user._id }, { $set: { createdAt: new Date(Date.now() - 2 * 86_400_000) } });
    for (let index = 0; index < 15; index += 1) {
      const gig = await createGig(client.user._id, { title: `Gig ${index}` });
      const response = await rpc(artist.headers, "applyToGig", { ...input, gigId: String(gig._id), coverNote: `${NOTE} Set list number ${index + 1}.` });
      expect(response.status, JSON.stringify(response.body)).toBe(200);
    }
    const response = await rpc(artist.headers, "applyToGig", input);
    expect(response.status).toBe(429);
    expect(response.body.error.message).toContain("15 applications a day");
    expect(await writtenCounts()).toMatchObject({ applications: 15, bookings: 15, quotas: 15 });
  }, 60_000);

  it("withdraws: closes the pending offer and tells the client", async () => {
    const { artist, client, input } = await scenario();
    const applied = await rpc(artist.headers, "applyToGig", input);
    const response = await rpc(artist.headers, "withdrawApplication", { applicationId: applied.body.data.id });

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect((await ApplicationModel.findOne().lean())!.status).toBe("withdrawn");
    expect((await OfferModel.findOne().lean())!.status).toBe("withdrawn");
    expect(await NotificationModel.countDocuments({ userId: client.user._id })).toBe(2);
    expect(await MessageModel.countDocuments()).toBe(2);
    const snapshot = (await rpc(client.headers, "snapshot", { role: "client" })).body.data;
    expect(snapshot.conversations[0].proposals[0].status).toBe("withdrawn");
  });

  it("refuses to withdraw once the offer is accepted", async () => {
    const { artist, input } = await scenario();
    const applied = await rpc(artist.headers, "applyToGig", input);
    await OfferModel.updateOne({}, { $set: { status: "accepted" } });
    const response = await rpc(artist.headers, "withdrawApplication", { applicationId: applied.body.data.id });
    expect(response.body.error.code).toBe("already_accepted");
    expect((await ApplicationModel.findOne().lean())!.status).toBe("submitted");
  });

  it("lists only the artist's applications, by status, with counts and a cursor", async () => {
    const { artist, client } = await scenario();
    for (let index = 0; index < 22; index += 1) {
      const gig = await createGig(client.user._id, { title: `Gig ${index}` });
      await ApplicationModel.create({
        gigId: gig._id,
        artistId: artist.profile._id,
        coverNote: NOTE,
        quotePaise: 100_000,
        status: index === 0 ? "declined" : "submitted",
      });
    }
    const other = await setupArtist();
    await ApplicationModel.create({ gigId: (await createGig(client.user._id))._id, artistId: other.profile._id, quotePaise: 100_000 });

    const first = (await rpc(artist.headers, "listMyApplications", { status: "submitted" })).body.data;
    expect(first.items).toHaveLength(20);
    expect(first.counts).toMatchObject({ submitted: 21, declined: 1, accepted: 0 });
    expect(first.items[0]).toMatchObject({ canWithdraw: true, gig: { clientDisplayName: "Riya" } });
    const second = (await rpc(artist.headers, "listMyApplications", { status: "submitted", cursor: first.nextCursor })).body.data;
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    expect(first.items.map((item: { id: string }) => item.id)).not.toContain(second.items[0].id);
  });

  it.each([
    ["daily count", ApplicationQuotaModel, "updateOne"],
    ["application", ApplicationModel, "create"],
    ["booking", BookingModel, "create"],
    ["offer", OfferModel, "create"],
    ["conversation", ConversationModel, "create"],
    ["system message", MessageModel, "create"],
    ["conversation preview", ConversationModel, "updateOne"],
    ["notification", NotificationModel, "updateOne"],
  ] as const)("rolls everything back when the %s write fails", async (_step, model, method) => {
    const { artist, input } = await scenario();
    const original = (model[method] as (...args: unknown[]) => unknown).bind(model);
    vi.spyOn(model as unknown as Record<string, (...args: unknown[]) => unknown>, method).mockImplementation((...args) => {
      // Let the daily-count row be created outside the transaction; fail only writes inside it.
      const options = args.at(-1) as { session?: unknown } | undefined;
      if (!options?.session) return original(...args);
      throw new Error("injected failure");
    });

    const response = await rpc(artist.headers, "applyToGig", input);

    expect(response.status).toBe(500);
    expect(await writtenCounts()).toEqual(NOTHING);
  });
});

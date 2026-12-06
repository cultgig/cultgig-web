import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { DAILY_INQUIRY_LIMIT } from "../../../src/domain/inquiries";
import { MAX_SAVED_ARTISTS } from "../../../src/domain/publicProfile";
import { indexModels } from "../models";
import { resetPublicProfileCacheForTests } from "../modules/artistProfile/publicProfile";
import {
  ArtistProfileModel,
  BlockedDateModel,
  PortfolioItemModel,
  SavedArtistModel,
  ServiceModel,
} from "../models/Marketplace";
import { clearCollections, createFakeAuthSession, seedUser } from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });
let replicaSet: MongoMemoryReplSet;
let sequence = 0;

const rpc = (headers: Record<string, string>, action: string, input: unknown) =>
  request(app).post("/api/rpc").set(headers).send({ action, input });

async function artist(overrides: Record<string, unknown> = {}) {
  const clerkUserId = `saved-artist-${++sequence}`;
  const user = await seedUser({ clerkUserId, roles: ["artist"], name: "Private Name" });
  const profile = await ArtistProfileModel.create({
    userId: user._id,
    slug: clerkUserId,
    displayName: `Artist ${sequence}`,
    primaryCategory: "music-and-bands",
    city: "Mumbai",
    status: "published",
    languages: ["Hindi", "English"],
    ...overrides,
  });
  return { user, profile };
}

async function client() {
  const clerkUserId = `saved-client-${++sequence}`;
  const user = await seedUser({ clerkUserId, roles: ["client"], name: "Riya Client" });
  return { user, headers: fakeAuth.authenticate(clerkUserId) };
}

describe("public artist profile and saved artists", () => {
  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-saved-tests" });
    await Promise.all(indexModels.map((model) => model.init()));
  }, 120_000);
  beforeEach(async () => {
    await clearCollections();
    resetPublicProfileCacheForTests();
  });
  afterAll(async () => {
    await mongoose.disconnect();
    await replicaSet?.stop();
  });

  it("projects services, portfolio, reviews and availability with no private fields", async () => {
    const a = await artist({ quickAnswers: { priceBand: "must-not-leak" }, strikes: 2 });
    await ServiceModel.create({ artistId: a.profile._id, title: "Wedding set", category: "music", basePricePaise: 2_500_000, unit: "per_event", inclusions: ["Sound check"] });
    await PortfolioItemModel.create({ artistId: a.profile._id, kind: "image", url: "https://example.test/a.jpg", title: "Stage", order: 0 });
    const blocked = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    await BlockedDateModel.create({ artistId: a.profile._id, date: blocked, reason: "manual" });
    const c = await client();

    const response = await rpc(c.headers, "getPublicArtistProfile", { slug: a.profile.slug });
    expect(response.status).toBe(200);
    const data = response.body.data;
    expect(data.services[0]).toMatchObject({ title: "Wedding set", fromPricePaise: 2_500_000, unit: "per event", inclusions: ["Sound check"] });
    expect(data.portfolio.items).toHaveLength(1);
    expect(data.languages).toEqual(["Hindi", "English"]);
    expect(Object.keys(data.availability)).toHaveLength(60);
    expect(Object.values(data.availability).every((v) => typeof v === "boolean")).toBe(true);
    const text = JSON.stringify(data);
    for (const secret of ["must-not-leak", "strikes", "userId", "email", "phone", "payout", "quickAnswers", "reason", String(a.user._id), "@example.test"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("pages portfolio and reviews by cursor", async () => {
    const a = await artist();
    await PortfolioItemModel.insertMany(Array.from({ length: 11 }, (_, i) => ({
      artistId: a.profile._id, kind: "image", url: `https://example.test/${i}.jpg`, title: `Item ${i}`, order: i,
    })));
    const first = await rpc({}, "getPublicArtistProfile", { slug: a.profile.slug });
    expect(first.body.data.portfolio.items).toHaveLength(9);
    const cursor = first.body.data.portfolio.nextCursor;
    expect(cursor).toBeTruthy();
    const more = await rpc({}, "getPublicArtistProfile", { slug: a.profile.slug, portfolioCursor: cursor });
    expect(more.body.data.portfolio.items.map((i: { title: string }) => i.title)).toEqual(["Item 9", "Item 10"]);
    expect(more.body.data.portfolio.nextCursor).toBeNull();
  });

  it("answers a matching If-None-Match with 304 and serves repeat visits from the cache", async () => {
    const a = await artist();
    const first = await request(app).post("/api/rpc").send({ action: "getPublicArtistProfile", input: { slug: a.profile.slug } });
    const etag = first.headers.etag;
    expect(etag).toBeTruthy();
    await ArtistProfileModel.updateOne({ _id: a.profile._id }, { tagline: "Changed" });
    const again = await request(app).post("/api/rpc").set("If-None-Match", etag).send({ action: "getPublicArtistProfile", input: { slug: a.profile.slug } });
    expect(again.status).toBe(304);
    expect(again.text).toBe("");
    const stale = await request(app).post("/api/rpc").set("If-None-Match", "\"other\"").send({ action: "getPublicArtistProfile", input: { slug: a.profile.slug } });
    expect(stale.status).toBe(200);
    expect(stale.body.data.tagline).toBe(""); // still the 60-second cached copy
  });

  it("does not serve an unpublished artist", async () => {
    const a = await artist({ status: "draft" });
    const response = await rpc({}, "getPublicArtistProfile", { slug: a.profile.slug });
    expect(response.status).toBe(404);
  });

  it("saves idempotently, reports the state and lists newest first", async () => {
    const c = await client();
    const one = await artist();
    const two = await artist();
    const id = (x: typeof one) => String(x.profile._id);

    expect((await rpc(c.headers, "toggleSavedArtist", { artistProfileId: id(one), saved: true })).body.data).toEqual({ saved: true });
    expect((await rpc(c.headers, "toggleSavedArtist", { artistProfileId: id(one), saved: true })).body.data).toEqual({ saved: true });
    await rpc(c.headers, "toggleSavedArtist", { artistProfileId: id(two), saved: true });
    expect(await SavedArtistModel.countDocuments({})).toBe(2);

    const list = await rpc(c.headers, "listSavedArtists", {});
    expect(list.body.data.items.map((i: { id: string }) => i.id)).toEqual([id(two), id(one)]);
    expect(list.body.data.items[0].savedAt).toBeTruthy();
    expect(JSON.stringify(list.body.data)).not.toContain("userId");

    expect((await rpc(c.headers, "toggleSavedArtist", { artistProfileId: id(one), saved: false })).body.data).toEqual({ saved: false });
    expect((await rpc(c.headers, "toggleSavedArtist", { artistProfileId: id(one), saved: false })).body.data).toEqual({ saved: false });
    expect((await rpc(c.headers, "toggleSavedArtist", { artistProfileId: id(two) })).body.data).toEqual({ saved: false });
  });

  it(`caps a client at ${MAX_SAVED_ARTISTS} saved artists`, async () => {
    const c = await client();
    const profiles = await ArtistProfileModel.insertMany(Array.from({ length: MAX_SAVED_ARTISTS + 1 }, (_, i) => ({
      userId: new mongoose.Types.ObjectId(), slug: `cap-${i}`, displayName: `Cap ${i}`, primaryCategory: "music-and-bands", city: "Pune", status: "published",
    })));
    await SavedArtistModel.insertMany(profiles.slice(0, MAX_SAVED_ARTISTS).map((p) => ({ clientId: c.user._id, artistId: p._id })));
    const over = await rpc(c.headers, "toggleSavedArtist", { artistProfileId: String(profiles[MAX_SAVED_ARTISTS]._id), saved: true });
    expect(over.status).toBe(409);
    expect(await SavedArtistModel.countDocuments({ clientId: c.user._id })).toBe(MAX_SAVED_ARTISTS);
    // Already-saved artists still answer saved.
    const again = await rpc(c.headers, "toggleSavedArtist", { artistProfileId: String(profiles[0]._id), saved: true });
    expect(again.body.data).toEqual({ saved: true });
  });

  it("hides unpublished artists from the saved list and counts them", async () => {
    const c = await client();
    const visible = await artist();
    const hidden = await artist();
    await SavedArtistModel.create({ clientId: c.user._id, artistId: hidden.profile._id });
    await SavedArtistModel.create({ clientId: c.user._id, artistId: visible.profile._id });
    await ArtistProfileModel.updateOne({ _id: hidden.profile._id }, { status: "paused" });
    const list = await rpc(c.headers, "listSavedArtists", {});
    expect(list.body.data.items.map((i: { id: string }) => i.id)).toEqual([String(visible.profile._id)]);
    expect(list.body.data.hiddenCount).toBe(1);
  });

  it("refuses to save an unpublished artist or your own profile, and keeps lists private", async () => {
    const c = await client();
    const draft = await artist({ status: "draft" });
    expect((await rpc(c.headers, "toggleSavedArtist", { artistProfileId: String(draft.profile._id), saved: true })).status).toBe(404);
    const other = await client();
    const pub = await artist();
    await rpc(c.headers, "toggleSavedArtist", { artistProfileId: String(pub.profile._id), saved: true });
    expect((await rpc(other.headers, "listSavedArtists", {})).body.data.items).toEqual([]);
  });

  it("keeps the per-day inquiry cap when quotes are requested for several saved artists", async () => {
    const c = await client();
    const artists = [];
    for (let i = 0; i < DAILY_INQUIRY_LIMIT + 1; i += 1) artists.push(await artist());
    const statuses: number[] = [];
    for (const a of artists) {
      const response = await rpc(c.headers, "createInquiry", {
        artistProfileId: String(a.profile._id),
        inquiry: {
          eventTitle: "Sangeet", eventType: "Sangeet", eventDate: "2099-01-15", eventTime: "", city: "Mumbai",
          venue: "Garden", duration: "3 hours", requirements: "", estimatedBudgetInr: 20_000,
        },
        message: "Are you free for our sangeet?",
      });
      statuses.push(response.status);
    }
    expect(statuses.slice(0, DAILY_INQUIRY_LIMIT).every((s) => s === 200)).toBe(true);
    expect(statuses[DAILY_INQUIRY_LIMIT]).not.toBe(200);
  });
});

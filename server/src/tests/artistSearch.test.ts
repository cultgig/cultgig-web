import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import mongoose, { Types } from "mongoose";
import request from "supertest";
import { createApp } from "../app";
import type { AuthenticatedUser } from "../middleware/auth";
import { ArtistProfileModel, AvailabilityRuleModel, BlockedDateModel, ServiceModel } from "../models/Marketplace";
import { searchArtistsInput, searchArtists, getSearchFacets, resetSearchFacetsCacheForTests } from "../modules/search/artistSearch";
import { createService, deleteService, toggleService, updateService } from "../modules/services/actions";
import { backfillArtistPricing } from "../scripts/backfillArtistPricing";
import { resetRpcRateLimitsForTests } from "../rpc/router";
import { clearCollections, createFakeAuthSession, seedUser, startTestDatabase, stopTestDatabase } from "./helpers";

const app = createApp({ authDependencies: createFakeAuthSession().authDependencies });
let counter = 0;

async function seedArtist(overrides: Record<string, unknown> = {}) {
  counter += 1;
  const user = await seedUser({ clerkUserId: `search-artist-${counter}`, email: `search-artist-${counter}@example.test`, name: `Artist ${counter}`, roles: ["artist"] });
  const profile = await ArtistProfileModel.create({
    userId: user._id,
    slug: `search-artist-${counter}`,
    displayName: `Artist ${counter}`,
    primaryCategory: "music-and-bands",
    city: "Mumbai",
    status: "published",
    publishedAt: new Date(Date.UTC(2026, 0, 1, 0, counter)),
    ...overrides,
  });
  return { user, profile };
}

const actorFor = (user: { _id: Types.ObjectId }): AuthenticatedUser => ({
  id: String(user._id), clerkUserId: "x", roles: ["artist"], activeRole: "artist", status: "active", isAdmin: false,
});
const search = (input: Record<string, unknown> = {}) => searchArtists(searchArtistsInput.parse(input));
const names = async (input: Record<string, unknown> = {}) => (await search(input)).items.map((item) => item.displayName);
const serviceInput = (basePricePaise: number, title = "Wedding set") => ({
  title, description: "", category: "music-and-bands" as const, basePricePaise, unit: "per_event" as const,
  inclusions: [], addOns: [], travelFeePaise: 0,
});

describe("artist search", () => {
  beforeAll(async () => {
    await startTestDatabase();
    await ArtistProfileModel.createIndexes();
    await BlockedDateModel.createIndexes();
  });
  beforeEach(async () => {
    await clearCollections();
    resetSearchFacetsCacheForTests();
    resetRpcRateLimitsForTests();
    counter = 0;
  });
  afterAll(stopTestDatabase);

  it("only returns published profiles", async () => {
    await seedArtist({ displayName: "Live" });
    await seedArtist({ displayName: "Draft", status: "draft" });
    await seedArtist({ displayName: "Paused", status: "paused" });
    await seedArtist({ displayName: "Suspended", status: "suspended" });
    expect(await names()).toEqual(["Live"]);
    expect(await names({ q: "Suspended" })).toEqual([]);
  });

  it("returns only the public card fields", async () => {
    const { profile } = await seedArtist({
      displayName: "Card Artist",
      quickAnswers: { eventSpecialties: ["wedding", "corporate", "birthday_party", "college_fest"], replySpeed: "same_day", secretNote: "private" },
      cover: { publicId: "cover-1", url: "https://example.test/c.jpg" },
      avatar: { publicId: "avatar-1", url: "https://example.test/a.jpg" },
      responseStats: { medianReplyMinutes: 30, recentReplyMinutes: [30] },
      strikes: 2,
    });
    const result = await search();
    const [card] = result.items;
    expect(Object.keys(card!).sort()).toEqual([
      "avatarPublicId", "city", "coverPublicId", "displayName", "fromPricePaise", "id", "primaryCategory",
      "ratingAvg", "ratingCount", "responseLabel", "signals", "slug", "specialtyChips",
    ]);
    expect(card).toMatchObject({ id: String(profile._id), coverPublicId: "cover-1", avatarPublicId: "avatar-1", responseLabel: "Replies within an hour", fromPricePaise: null });
    expect(card!.specialtyChips.length).toBeLessThanOrEqual(3);
    const serialized = JSON.stringify(result);
    for (const secret of ["example.test", "userId", "quickAnswers", "strike", "secretNote", "status", "email", "phone"]) expect(serialized).not.toContain(secret);
  });

  it("combines category, city, rating, price and event type filters", async () => {
    await seedArtist({ displayName: "A", city: "Delhi", ratingAvg: 4.6, ratingCount: 5, minServicePricePaise: 500_000, maxServicePricePaise: 900_000, quickAnswers: { eventSpecialties: ["wedding"] } });
    await seedArtist({ displayName: "B", city: "Delhi", ratingAvg: 3.2, ratingCount: 2, minServicePricePaise: 200_000, maxServicePricePaise: 300_000 });
    await seedArtist({ displayName: "C", city: "Mumbai", primaryCategory: "mehendi-artists", ratingAvg: 4.9, ratingCount: 9, minServicePricePaise: 100_000, maxServicePricePaise: 150_000, quickAnswers: { eventSpecialties: ["wedding"] } });
    expect((await names({ city: "Delhi" })).sort()).toEqual(["A", "B"]);
    expect(await names({ category: "mehendi-artists" })).toEqual(["C"]);
    expect((await names({ minRating: 4 })).sort()).toEqual(["A", "C"]);
    expect(await names({ minRating: 4.5, city: "Delhi" })).toEqual(["A"]);
    expect((await names({ eventType: "wedding" })).sort()).toEqual(["A", "C"]);
    expect(await names({ maxPricePaise: 250_000 }).then((list) => list.sort())).toEqual(["B", "C"]);
    expect(await names({ minPricePaise: 600_000 })).toEqual(["A"]);
    expect(await names({ city: "Delhi", maxPricePaise: 250_000, minRating: 3 })).toEqual(["B"]);
    expect(await names({ category: "mehendi-artists", city: "Delhi" })).toEqual([]);
  });

  it("filters on the denormalised price, kept current by service writes", async () => {
    // No services exist, yet the stored field decides: nothing is joined.
    await seedArtist({ displayName: "Stored", minServicePricePaise: 100_000, maxServicePricePaise: 100_000 });
    expect(await names({ maxPricePaise: 150_000 })).toEqual(["Stored"]);

    const { user, profile } = await seedArtist({ displayName: "Priced" });
    const actor = actorFor(user);
    const cheap = await createService(actor, serviceInput(400_000, "Cheap"));
    const dear = await createService(actor, serviceInput(900_000, "Dear"));
    let stored = await ArtistProfileModel.findById(profile._id).lean();
    expect([stored?.minServicePricePaise, stored?.maxServicePricePaise]).toEqual([400_000, 900_000]);

    await updateService(actor, cheap.id, { basePricePaise: 300_000 });
    await toggleService(actor, dear.id, false);
    stored = await ArtistProfileModel.findById(profile._id).lean();
    expect([stored?.minServicePricePaise, stored?.maxServicePricePaise]).toEqual([300_000, 300_000]);
    expect(await names({ maxPricePaise: 350_000 })).toContain("Priced");

    await deleteService(actor, cheap.id);
    stored = await ArtistProfileModel.findById(profile._id).lean();
    expect([stored?.minServicePricePaise, stored?.maxServicePricePaise]).toEqual([null, null]);
    expect(await names({ maxPricePaise: 5_000_000 })).not.toContain("Priced");
  });

  it("backfills pricing for profiles that predate the field", async () => {
    const { profile } = await seedArtist();
    await ServiceModel.create({ artistId: profile._id, ...serviceInput(250_000), isActive: true });
    await ServiceModel.create({ artistId: profile._id, ...serviceInput(750_000, "Other"), isActive: true });
    await ServiceModel.create({ artistId: profile._id, ...serviceInput(10_000_000, "Hidden"), isActive: false });
    expect(await backfillArtistPricing(0)).toBe(1);
    const stored = await ArtistProfileModel.findById(profile._id).lean();
    expect([stored?.minServicePricePaise, stored?.maxServicePricePaise]).toEqual([250_000, 750_000]);
  });

  it("ranks a name match above a bio match", async () => {
    await seedArtist({ displayName: "Quiet Trio", bio: "We play sitar and sometimes sufi nights for weddings." });
    await seedArtist({ displayName: "Sufi Collective", bio: "Live music." });
    await seedArtist({ displayName: "Dance Crew", tagline: "Sufi fusion dance", bio: "Choreography." });
    expect(await names({ q: "sufi" })).toEqual(["Sufi Collective", "Dance Crew", "Quiet Trio"]);
  });

  it("excludes artists blocked on, or not working, the requested day", async () => {
    // 2027-03-10 is a Wednesday; 2027-03-13 is a Saturday.
    const free = await seedArtist({ displayName: "Free" });
    const blocked = await seedArtist({ displayName: "Blocked" });
    const wedOff = await seedArtist({ displayName: "WedOff" });
    const satOptIn = await seedArtist({ displayName: "SatOptIn" });
    await BlockedDateModel.create({ artistId: blocked.profile._id, date: "2027-03-10", reason: "manual" });
    await BlockedDateModel.create({ artistId: free.profile._id, date: "2027-03-11", reason: "manual" });
    const week = (open: number[]) => Array.from({ length: 7 }, (_, day) => ({ day, available: open.includes(day) }));
    await AvailabilityRuleModel.create({ artistId: wedOff.profile._id, weekly: week([1, 2, 4, 5]) });
    await AvailabilityRuleModel.create({ artistId: satOptIn.profile._id, weekly: week([1, 2, 3, 4, 5, 6]) });

    expect((await names({ availableOn: "2027-03-10" })).sort()).toEqual(["Free", "SatOptIn"]);
    expect((await search({ availableOn: "2027-03-10" })).items.every((item) => item.isAvailableOnRequestedDate === true)).toBe(true);
    expect((await names({ availableOn: "2027-03-11" })).sort()).toEqual(["Blocked", "SatOptIn", "WedOff"]);
    // Saturday: the default week is closed, so only the artist who opted in is free.
    expect(await names({ availableOn: "2027-03-13" })).toEqual(["SatOptIn"]);
    expect((await search()).items.every((item) => item.isAvailableOnRequestedDate === undefined)).toBe(true);
  });

  describe("cursor pagination", () => {
    const sorts = ["best", "rating", "price_low", "price_high", "newest"] as const;

    async function seedMany(count: number) {
      for (let index = 0; index < count; index += 1) {
        await seedArtist({
          displayName: `Sufi ${String(index).padStart(2, "0")}`,
          // Plenty of ties, so the _id tiebreak is what keeps the order stable.
          ratingAvg: [0, 4, 4.5, 4][index % 4],
          ratingCount: index % 3,
          completedBookings: index % 2,
          minServicePricePaise: 100_000 * ((index % 3) + 1),
          maxServicePricePaise: 400_000,
          publishedAt: new Date(Date.UTC(2026, 0, 1, 0, Math.floor(index / 2))),
        });
      }
    }

    async function pageThrough(input: Record<string, unknown>, onPage?: (pageNumber: number) => Promise<void>) {
      const seen: string[] = [];
      let cursor: string | undefined;
      for (let pageNumber = 1; pageNumber < 50; pageNumber += 1) {
        const page = await search({ ...input, limit: 4, ...(cursor ? { cursor } : {}) });
        seen.push(...page.items.map((item) => item.id));
        await onPage?.(pageNumber);
        if (!page.nextCursor) return seen;
        cursor = page.nextCursor;
      }
      throw new Error("pagination never ended");
    }

    it.each(sorts)("walks every artist once for sort %s", async (sort) => {
      await seedMany(13);
      const everyone = (await ArtistProfileModel.find({ status: "published" }).lean()).map((profile) => String(profile._id));
      const seen = await pageThrough({ sort });
      expect(new Set(seen).size).toBe(seen.length);
      expect([...seen].sort()).toEqual([...everyone].sort());
      // The same query, run again, returns the same order.
      expect(await pageThrough({ sort })).toEqual(seen);
    });

    it("walks a text search in score order, once each", async () => {
      await seedMany(11);
      const seen = await pageThrough({ q: "sufi" });
      expect(seen).toHaveLength(11);
      expect(new Set(seen).size).toBe(11);
    });

    it.each([...sorts, "text"] as const)("loses and repeats nothing when a profile is published mid-pagination (%s)", async (sort) => {
      await seedMany(12);
      const input = sort === "text" ? { q: "sufi" } : { sort };
      const before = (await ArtistProfileModel.find({ status: "published" }).lean()).map((profile) => String(profile._id));
      let late: string | undefined;
      const seen = await pageThrough(input, async (pageNumber) => {
        if (pageNumber !== 1) return;
        const added = await seedArtist({ displayName: "Sufi Newcomer", ratingAvg: 5, ratingCount: 9, completedBookings: 9, minServicePricePaise: 50_000, maxServicePricePaise: 50_000, publishedAt: new Date() });
        late = String(added.profile._id);
      });
      expect(new Set(seen).size).toBe(seen.length);
      for (const id of before) expect(seen).toContain(id);
      expect(seen.filter((id) => id === late).length).toBeLessThanOrEqual(1);
    });

    it("rejects a cursor from a different search", async () => {
      await seedMany(6);
      const page = await search({ sort: "newest", limit: 2 });
      await expect(search({ sort: "rating", limit: 2, cursor: page.nextCursor! })).rejects.toThrow(/no longer valid/);
      await expect(search({ cursor: "not-a-cursor" })).rejects.toThrow(/no longer valid/);
    });

    it("counts only on the first page, capped, and says it is approximate", async () => {
      await seedMany(6);
      const first = await search({ limit: 2 });
      expect(first).toMatchObject({ totalIsApproximate: true, approximateCount: 6 });
      const second = await search({ limit: 2, cursor: first.nextCursor! });
      expect(second.approximateCount).toBeUndefined();
      expect(second.totalIsApproximate).toBe(true);
    });
  });

  it("uses at most three database operations per search", async () => {
    const seenOperations: string[] = [];
    await seedArtist({ displayName: "Sufi Ops" });
    mongoose.set("debug", (collection: string, method: string) => { seenOperations.push(`${collection}.${method}`); });
    try {
      const everything = { q: "sufi", category: "music-and-bands", city: "Mumbai", minRating: 0, maxPricePaise: 9_000_000, eventType: "wedding", availableOn: "2027-03-10", sort: "best" };
      for (const input of [{}, { q: "sufi" }, { sort: "price_low" }, { availableOn: "2027-03-10" }, everything]) {
        seenOperations.length = 0;
        await search(input);
        expect(seenOperations.length, JSON.stringify(input)).toBeLessThanOrEqual(3);
        expect(seenOperations.length).toBeGreaterThan(0);
      }
      const next = await search({ limit: 1 });
      seenOperations.length = 0;
      await search({ limit: 1, cursor: next.nextCursor ?? undefined });
      expect(seenOperations.length).toBeLessThanOrEqual(2);
    } finally {
      mongoose.set("debug", false);
    }
  });

  describe("facets", () => {
    it("lists categories, top cities and the price range, then serves them from memory", async () => {
      await seedArtist({ city: "Delhi", minServicePricePaise: 100_000, maxServicePricePaise: 300_000 });
      await seedArtist({ city: "Delhi", primaryCategory: "mehendi-artists", minServicePricePaise: 200_000, maxServicePricePaise: 800_000 });
      await seedArtist({ city: "Pune" });
      await seedArtist({ city: "Goa", status: "draft" });
      const facets = await getSearchFacets();
      expect(facets.categories).toEqual(expect.arrayContaining([{ slug: "music-and-bands", count: 2 }, { slug: "mehendi-artists", count: 1 }]));
      expect(facets.cities[0]).toEqual({ city: "Delhi", count: 2 });
      expect(facets.cities.map((item) => item.city)).not.toContain("Goa");
      expect(facets.priceRange).toEqual({ minPaise: 100_000, maxPaise: 800_000 });
      const localPriceRange = await getSearchFacets({ category: "music-and-bands", city: "Delhi" });
      expect(localPriceRange.priceRange).toEqual({
        minPaise: 100_000,
        maxPaise: 300_000,
        p25Paise: 100_000,
      });

      await clearCollections();
      expect(await getSearchFacets()).toEqual(facets);
    });
  });

  describe("over RPC", () => {
    const call = (action: string, input: unknown) => request(app).post("/api/rpc").send({ action, input });

    it("is open to signed-out callers and returns only cards", async () => {
      await seedArtist({ displayName: "Open Door" });
      const response = await call("searchArtists", { q: "open" });
      expect(response.status).toBe(200);
      expect(response.body.data.items.map((item: { displayName: string }) => item.displayName)).toEqual(["Open Door"]);
      expect((await call("getSearchFacets", {})).status).toBe(200);
    });

    it("refuses unknown keys, oversized pages and operator objects", async () => {
      expect((await call("searchArtists", { limit: 25 })).status).toBe(400);
      expect((await call("searchArtists", { status: "draft" })).status).toBe(400);
      expect((await call("searchArtists", { city: { $ne: "" } })).status).toBe(400);
      expect((await call("searchArtists", { q: "x".repeat(81) })).status).toBe(400);
      expect((await call("searchArtists", { minRating: 2 })).status).toBe(400);
      expect((await call("searchArtists", { minPricePaise: 500, maxPricePaise: 100 })).status).toBe(400);
    });

    it("limits a signed-out address to 60 searches a minute", async () => {
      const statuses: number[] = [];
      for (let attempt = 0; attempt < 62; attempt += 1) statuses.push((await call("searchArtists", {})).status);
      expect(statuses.slice(0, 60).every((status) => status === 200)).toBe(true);
      expect(statuses.slice(60)).toEqual([429, 429]);
    });
  });
});

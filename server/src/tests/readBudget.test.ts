import { writeFileSync } from "node:fs";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { istDateOnly } from "../../../src/domain/availability";
import { createApp } from "../app";
import {
  ApplicationModel,
  ArtistProfileModel,
  GigModel,
  MessageModel,
  NotificationModel,
  ReviewModel,
  SavedArtistModel,
  ServiceModel,
} from "../models/Marketplace";
import { resetPublicProfileCacheForTests } from "../modules/artistProfile/publicProfile";
import { resetSearchFacetsCacheForTests } from "../modules/search/artistSearch";
import { invalidateDashboard } from "../modules/dashboard/cache";
import { clearPublicAvailabilityCache } from "../modules/availability/actions";
import { resetSnapshotCacheForTests } from "../modules/snapshot";
import { resetRpcRateLimitsForTests } from "../rpc/router";
import { seedBooking, seedConversation, seedPair, HOUR } from "./bookingFixtures";
import { clearCollections, countMongoOperations, createFakeAuthSession, seedUser, startTestDatabase, stopTestDatabase } from "./helpers";

/**
 * How many database operations each client screen costs. Atlas Free allows 100 a second, and every
 * client who opens a screen adds to it, so a screen that needs more than the budget fails here.
 * `docs/FREE_PLAN_LIMITS.md` lists the same numbers.
 */
const SCREEN_BUDGET = 5;
/** What a signed-in session pays once, when it opens, on top of any screen. */
const SESSION_BUDGET = 18;
/** What the app pays each time it asks "anything new?" and nothing is. */
const REFRESH_BUDGET = 4;

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });

interface Fixture {
  headers: Record<string, string>;
  gigId: string;
  bookingId: string;
  conversationId: string;
  artistSlug: string;
}
let fixture: Fixture;

async function seedClientWithHistory(): Promise<Fixture> {
  const clerkUserId = "budget-client";
  const pair = await seedPair();
  // Use one account for the client so every screen reads real rows.
  const client = pair.client;
  await client.updateOne({ clerkUserId });
  const headers = fakeAuth.authenticate(clerkUserId);

  const artists = [pair.profile];
  for (let index = 0; index < 7; index += 1) {
    const user = await seedUser({ clerkUserId: `budget-artist-${index}`, email: `budget-${index}@example.test`, roles: ["artist"] });
    artists.push(await ArtistProfileModel.create({
      userId: user._id,
      slug: `budget-artist-${index}`,
      displayName: `Budget Artist ${index}`,
      primaryCategory: "music-and-bands",
      city: index % 2 ? "Delhi" : "Mumbai",
      status: "published",
      publishedAt: new Date(),
    }));
  }
  await ServiceModel.insertMany(artists.map((profile) => ({
    artistId: profile._id, title: "Set", description: "", category: "music-and-bands", basePricePaise: 500_000, unit: "per_event", inclusions: [], addOns: [], travelFeePaise: 0, isActive: true,
  })));
  await SavedArtistModel.insertMany(artists.slice(0, 4).map((profile) => ({ clientId: client._id, artistId: profile._id })));

  const expiresAt = new Date(Date.now() + 14 * 24 * HOUR);
  const gigs = await GigModel.insertMany([0, 1, 2].map((index) => ({
    clientId: client._id,
    title: `Budget gig ${index}`,
    category: "music-and-bands",
    description: "A test event",
    city: "Mumbai",
    venueType: "indoor",
    eventDate: istDateOnly(new Date(Date.now() + 30 * 24 * HOUR)),
    startTime: "19:00",
    durationHours: 3,
    budgetMinPaise: 100_000,
    budgetMaxPaise: 300_000,
    status: index === 2 ? "draft" : "open",
    publishedAt: new Date(),
    expiresAt,
  })));
  await ApplicationModel.insertMany(artists.slice(0, 5).map((profile, index) => ({
    gigId: gigs[0]!._id, artistId: profile._id, coverNote: `Note ${index}`, quotePaise: 150_000 + index * 10_000,
  })));

  const booking = await seedBooking(pair, "awaiting_payment", new Date(Date.now() + 20 * 24 * HOUR), { paymentDueAt: new Date(Date.now() + 40 * HOUR) });
  await seedBooking(pair, "completed", new Date(Date.now() - 20 * 24 * HOUR));
  const conversation = await seedConversation(pair, booking._id);
  await MessageModel.insertMany([0, 1, 2, 3].map((index) => ({
    conversationId: conversation._id, senderId: index % 2 ? pair.artist._id : client._id, body: `Message ${index}`,
  })));
  await NotificationModel.insertMany([0, 1, 2, 3, 4].map((index) => ({
    userId: client._id, type: "message", title: `Note ${index}`, body: "Something happened", link: "/messages",
  })));
  const completed = await seedBooking(pair, "completed", new Date(Date.now() - 40 * 24 * HOUR));
  await ReviewModel.create({ bookingId: completed._id, artistId: pair.artist._id, clientId: client._id, rating: 5, text: "Great" });
  await ArtistProfileModel.createIndexes();

  return {
    headers,
    gigId: String(gigs[0]!._id),
    bookingId: String(booking._id),
    conversationId: String(conversation._id),
    artistSlug: pair.profile.slug as string,
  };
}

const call = (action: string, input: unknown = {}, signedIn = true) => {
  const req = request(app).post("/api/rpc");
  if (signedIn) req.set(fixture.headers);
  return req.send({ action, input });
};

/** Operations for one screen: its calls run one after another, as a cold visit (no caches warm). */
async function operationsFor(calls: [string, unknown?][], signedIn = true): Promise<number> {
  resetPublicProfileCacheForTests();
  resetSearchFacetsCacheForTests();
  resetSnapshotCacheForTests();
  clearPublicAvailabilityCache();
  const { total } = await countMongoOperations(async () => {
    for (const [action, input] of calls) {
      const one = await countMongoOperations(async () => {
        const response = await call(action, input ?? {}, signedIn);
        expect(response.status, `${action}: ${JSON.stringify(response.body)}`).toBe(200);
      });
      perAction[action] = [...(perAction[action] ?? []), one.total];
      perCommand[action] = one.byCommand;
    }
  });
  return total;
}

const results: Record<string, number> = {};
const perAction: Record<string, number[]> = {};
const perCommand: Record<string, Record<string, number>> = {};

beforeAll(async () => {
  await startTestDatabase();
});
beforeEach(async () => {
  await clearCollections();
  resetRpcRateLimitsForTests();
  fixture = await seedClientWithHistory();
  const user = await seedUser({ clerkUserId: "unused-invalidator", email: "unused@example.test" });
  invalidateDashboard(String(user._id));
});
afterAll(async () => {
  if (process.env.READ_BUDGET_OUT) writeFileSync(process.env.READ_BUDGET_OUT, JSON.stringify({ results, perAction }, null, 1));
  await stopTestDatabase();
});

describe("database operations per client screen", () => {
  const screens: Record<string, (f: () => Fixture) => { calls: [string, unknown?][]; signedIn?: boolean }> = {
    "Home (signed out)": () => ({ calls: [["searchArtists", { limit: 8 }]], signedIn: false }),
    "Explore": () => ({ calls: [["searchArtists", { limit: 12 }], ["getSearchFacets"]], signedIn: false }),
    "Category page": () => ({ calls: [["searchArtists", { category: "music-and-bands", limit: 12 }], ["getSearchFacets"]], signedIn: false }),
    "Artist profile": (f) => ({
      calls: [
        ["getPublicArtistProfile", { slug: f().artistSlug }],
        ["searchArtists", { category: "music-and-bands", limit: 4 }],
      ],
      signedIn: false,
    }),
    "Client dashboard": () => ({ calls: [["getClientDashboard"]] }),
    "Saved artists": () => ({ calls: [["listSavedArtists", {}]] }),
    "Compare (3 artists)": (f) => {
      const day = istDateOnly(new Date(Date.now() + 30 * 24 * HOUR));
      return { calls: ["budget-artist-0", "budget-artist-1", f().artistSlug].map((slug) => ["getPublicAvailability", { slug, from: day, to: day }] as [string, unknown]) };
    },
    "My gigs": () => ({ calls: [["listMyGigs", {}]] }),
    "Gig detail with applicants": (f) => ({ calls: [["getMyGig", { gigId: f().gigId }], ["listGigApplicants", { gigId: f().gigId }]] }),
    "Post a gig": () => ({ calls: [["getSearchFacets"]] }),
    "Applications inbox": () => ({ calls: [["listMyInquiries", { as: "client" }], ["listMyBookings", { role: "client" }]] }),
    "Messages": (f) => ({ calls: [["listConversations"], ["getMessages", { conversationId: f().conversationId }]] }),
    "Bookings": () => ({ calls: [["listMyBookings", { role: "client" }]] }),
    "Booking detail": (f) => ({ calls: [["getBooking", { id: f().bookingId }]] }),
    "Checkout": (f) => ({ calls: [["getBooking", { id: f().bookingId }], ["getFirstBookingGuide"]] }),
    "Reviews": () => ({ calls: [["listMyClientReviews", {}]] }),
    "Notifications": () => ({ calls: [["listNotifications", {}]] }),
    "Settings and onboarding": () => ({ calls: [["getClientOnboarding"]] }),
  };

  for (const [name, build] of Object.entries(screens)) {
    it(`${name} stays within ${SCREEN_BUDGET} operations`, async () => {
      const { calls, signedIn } = build(() => fixture);
      const total = await operationsFor(calls, signedIn ?? true);
      results[name] = total;
      expect(total).toBeLessThanOrEqual(SCREEN_BUDGET);
    });
  }

  it(`opening the app costs at most ${SESSION_BUDGET} operations once; refreshing it costs at most ${REFRESH_BUDGET}`, async () => {
    const first = await operationsFor([["snapshot", { role: "client" }]]);
    results["App start (full snapshot, once per session)"] = first;
    expect(first).toBeLessThanOrEqual(SESSION_BUDGET);

    const full = await call("snapshot", { role: "client" });
    const version = full.body.data.snapshotVersion as string;
    expect(version).toBeTruthy();

    // The app asks "anything newer than this?" after every change. Nothing changed: no rebuild.
    resetSnapshotCacheForTests();
    const refresh = await countMongoOperations(async () => {
      const response = await call("snapshot", { role: "client", sinceVersion: version });
      expect(response.body.data).toEqual({ unchanged: true, snapshotVersion: version });
    });
    results["App refresh, nothing changed"] = refresh.total;
    expect(refresh.total).toBeLessThanOrEqual(REFRESH_BUDGET);

    // Asking again within a few seconds is answered from memory: just the sign-in checks.
    const again = await countMongoOperations(async () => {
      expect((await call("snapshot", { role: "client", sinceVersion: version })).status).toBe(200);
    });
    results["App refresh, repeated within 15 seconds"] = again.total;
    expect(again.total).toBeLessThanOrEqual(2);
  });
});

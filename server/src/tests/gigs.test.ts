import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import { ArtistProfileModel, GigModel } from "../models/Marketplace";
import { clearCollections, createFakeAuthSession, seedUser, startTestDatabase, stopTestDatabase } from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });

describe("artist gig discovery", () => {
  beforeAll(startTestDatabase);
  beforeEach(clearCollections);
  afterAll(stopTestDatabase);

  async function setupArtist(clerkUserId = "gig-artist") {
    const user = await seedUser({ clerkUserId, roles: ["artist"], email: `${clerkUserId}@private.test` });
    await ArtistProfileModel.create({
      userId: user._id,
      slug: clerkUserId,
      displayName: "Gig Artist",
      primaryCategory: "music-and-bands",
      secondaryCategories: ["djs-and-instrumentalists"],
      city: "Mumbai",
      status: "published",
    });
    return { user, headers: fakeAuth.authenticate(clerkUserId) };
  }

  async function createGig(clientId: Parameters<typeof GigModel.create>[0]["clientId"], overrides: Record<string, unknown> = {}) {
    return GigModel.create({
      clientId,
      title: "Wedding DJ performance",
      category: "music-and-bands",
      description: "A DJ for a private wedding celebration.",
      city: "Mumbai",
      venueType: "indoor",
      eventDate: "2099-01-15",
      startTime: "18:00",
      durationHours: 3,
      budgetMinPaise: 500_000,
      budgetMaxPaise: 1_000_000,
      status: "open",
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1_000),
      ...overrides,
    });
  }

  it("excludes expired gigs and the artist's own gigs", async () => {
    const { user, headers } = await setupArtist();
    const client = await seedUser({ clerkUserId: "gig-client", roles: ["client"] });
    const visible = await createGig(client._id);
    await createGig(client._id, { title: "Expired wedding gig", expiresAt: new Date(Date.now() - 1_000) });
    await createGig(user._id, { title: "Artist's own gig" });

    const response = await request(app).post("/api/rpc").set(headers).send({ action: "listOpenGigs", input: {} });

    expect(response.status).toBe(200);
    expect(response.body.data.items.map((gig: { id: string }) => gig.id)).toEqual([String(visible._id)]);
  });

  it("continues after a cursor row is removed without repeating the first page", async () => {
    const { headers } = await setupArtist();
    const client = await seedUser({ clerkUserId: "gig-page-client", roles: ["client"], name: "Riya Client" });
    const gigs = [];
    for (let index = 0; index < 21; index += 1) {
      gigs.push(await createGig(client._id, { title: `Wedding DJ performance ${String(index).padStart(2, "0")}` }));
    }

    const first = await request(app).post("/api/rpc").set(headers).send({
      action: "listOpenGigs",
      input: { sort: "newest" },
    });
    expect(first.status).toBe(200);
    expect(first.body.data.items).toHaveLength(20);
    const firstIds = first.body.data.items.map((gig: { id: string }) => gig.id);
    await GigModel.findByIdAndDelete(firstIds.at(-1)).exec();

    const second = await request(app).post("/api/rpc").set(headers).send({
      action: "listOpenGigs",
      input: { sort: "newest", cursor: first.body.data.nextCursor },
    });

    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.data.items).toHaveLength(1);
    expect(firstIds).not.toContain(second.body.data.items[0].id);
    expect(second.body.data.items[0].clientDisplayName).toBe("Riya");
    expect(second.body.data.items[0]).not.toHaveProperty("clientId");
    expect(second.body.data.items[0]).not.toHaveProperty("userId");
    expect(gigs).toHaveLength(21);
  });

  it("returns no private client data in gig projections", async () => {
    const { headers } = await setupArtist("gig-privacy-artist");
    const client = await seedUser({
      clerkUserId: "gig-private-client",
      roles: ["client"],
      email: "private-client@example.test",
      name: "Aarav Private",
    });
    await createGig(client._id);

    const response = await request(app).post("/api/rpc").set(headers).send({
      action: "listOpenGigs",
      input: {},
    });
    const serialized = JSON.stringify(response.body.data.items);

    expect(response.status).toBe(200);
    expect(response.body.data.items[0]).toMatchObject({
      clientDisplayName: "Aarav",
      matchScore: expect.any(Number),
      matchReasons: expect.any(Array),
    });
    expect(serialized).not.toContain("private-client@example.test");
    expect(serialized).not.toContain("clientId");
    expect(serialized).not.toContain("userId");
  });
});

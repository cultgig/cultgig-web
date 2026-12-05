import { trusted } from "../lib/db";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import type { AuthenticatedUser } from "../middleware/auth";
import {
  ApplicationModel,
  ArtistProfileModel,
  BookingModel,
  ConversationModel,
  GigModel,
  MessageModel,
  PayoutModel,
  ServiceModel,
} from "../models/Marketplace";
import { actionRegistry, explicitlyDeferred, isActionAllowed } from "../rpc/registry";
import { assertOwns } from "../rpc/ownership";
import { UserModel } from "../models/User";
import {
  clearCollections,
  createFakeAuthSession,
  seedUser,
  startTestDatabase,
  stopTestDatabase,
} from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });

const actor = (id: string, roles: AuthenticatedUser["roles"], isAdmin = false): AuthenticatedUser => ({
  id,
  clerkUserId: id,
  roles,
  activeRole: roles[0] ?? null,
  status: "active",
  isAdmin,
});

describe("RPC action registry", () => {
  it("maps every AuthApi and MarketplaceApi method to an action or an explicit client deferral", () => {
    const typesFile = new URL("../../../src/services/backend/types.ts", import.meta.url);
    const source = readFileSync(typesFile, "utf8");
    const methodNames = ["AuthApi", "MarketplaceApi"].flatMap((interfaceName) => {
      const start = source.indexOf(`export interface ${interfaceName} {`);
      const end = source.indexOf("\nexport interface ", start + 1);
      const body = source.slice(start, end === -1 ? source.length : end);
      return [...body.matchAll(/^\s{2}([A-Za-z_$][\w$]*)\??\s*\(/gm)].map((match) => match[1] ?? "");
    });

    const mappedNames = new Set([...Object.keys(actionRegistry), ...explicitlyDeferred]);
    expect(methodNames.filter((name) => !mappedNames.has(name))).toEqual([]);
    expect(explicitlyDeferred.filter((name) => name in actionRegistry)).toEqual([]);
  });

  it.each([
    ["anonymous", null],
    ["artist", actor("artist", ["artist"])],
    ["client", actor("client", ["client"])],
    ["owner", actor("owner", ["artist", "client"])],
    ["admin", actor("admin", [], true)],
  ] as const)("%s role permissions match every registered action", (_label, user) => {
    for (const action of Object.values(actionRegistry)) {
      const expected = action.roles.includes("public")
        || Boolean(user && (
          user.isAdmin
          || action.roles.length === 0
          || action.roles.some((role) => role !== "public" && role !== "admin" && user.roles.includes(role))
        ));
      expect(isActionAllowed(action, user), action.name).toBe(expected);
    }
  });

  it("allows only the resource owner or an admin through assertOwns", () => {
    expect(() => assertOwns({ ownerUserId: "artist-owner" }, actor("artist-owner", ["artist"]))).not.toThrow();
    expect(() => assertOwns({ ownerUserId: "artist-owner" }, actor("other-artist", ["artist"]))).toThrowError(
      expect.objectContaining({ code: "forbidden" }),
    );
    expect(() => assertOwns({ ownerUserId: "artist-owner" }, actor("admin", [], true))).not.toThrow();
  });
});

describe("RPC ownership and public projections", () => {
  beforeAll(startTestDatabase);
  beforeEach(clearCollections);
  afterAll(stopTestDatabase);

  it("denies guessed artist, service, application, booking, payout, and message ids", async () => {
    const [artistA, artistB, client] = await Promise.all([
      seedUser({ clerkUserId: "rpc-artist-a", roles: ["artist"] }),
      seedUser({ clerkUserId: "rpc-artist-b", roles: ["artist"] }),
      seedUser({ clerkUserId: "rpc-client", roles: ["client"] }),
    ]);
    const [profileA, profileB] = await Promise.all([
      ArtistProfileModel.create({
        userId: artistA._id,
        slug: "rpc-artist-a",
        displayName: "Artist A",
        primaryCategory: "music-and-bands",
        city: "Mumbai",
        status: "draft",
      }),
      ArtistProfileModel.create({
        userId: artistB._id,
        slug: "rpc-artist-b",
        displayName: "Artist B",
        primaryCategory: "music-and-bands",
        city: "Delhi",
        status: "draft",
      }),
    ]);
    const service = await ServiceModel.create({
      artistId: profileB._id,
      title: "Private service",
      category: "music-and-bands",
      basePricePaise: 25_000,
      unit: "per_event",
      durationMinutes: 60,
    });
    const gig = await GigModel.create({
      clientId: client._id,
      title: "Client gig",
      category: "music-and-bands",
      description: "A private event request",
      city: "Mumbai",
      venueType: "indoor",
      eventDate: "2027-01-01",
      startTime: "09:00",
      durationHours: 2,
      budgetMinPaise: 20_000,
      budgetMaxPaise: 30_000,
      status: "open",
      expiresAt: new Date("2027-01-02T00:00:00.000Z"),
    });
    const application = await ApplicationModel.create({
      gigId: gig._id,
      artistId: profileB._id,
      coverNote: "Artist B application",
      quotePaise: 25_000,
    });
    const booking = await BookingModel.create({
      artistId: artistB._id,
      clientId: client._id,
      eventDate: "2027-01-01",
      eventTime: "14:30",
      eventStartsAt: new Date("2027-01-01T09:00:00.000Z"),
      city: "Mumbai",
      agreedPaise: 25_000,
      feeSnapshot: {
        clientFeePaise: 4_900,
        clientTotalPaise: 29_900,
        artistCommissionPaise: 2_500,
        artistPayoutPaise: 22_500,
        cultgigRevenuePaise: 7_400,
      },
      status: "confirmed",
    });
    const payout = await PayoutModel.create({
      bookingId: booking._id,
      artistId: artistB._id,
      amountPaise: 22_500,
      mode: "manual",
      releaseAfter: new Date("2027-01-03T00:00:00.000Z"),
    });
    const conversation = await ConversationModel.create({
      participants: [artistB._id, client._id],
      context: { type: "gig", refId: gig._id },
    });
    await MessageModel.create({
      conversationId: conversation._id,
      senderId: artistB._id,
      body: "A private masked message",
    });

    const headers = fakeAuth.authenticate("rpc-artist-a");
    const calls = [
      ["getArtistProfile", { profileId: String(profileB._id) }],
      ["getService", { serviceId: String(service._id) }],
      ["getApplication", { applicationId: String(application._id) }],
      ["withdrawApplication", { applicationId: String(application._id) }],
      ["deleteService", { serviceId: String(service._id) }],
      ["getBooking", { id: String(booking._id) }],
      ["transitionBooking", { bookingId: String(booking._id), to: "cancelled" }],
      ["getPayout", { payoutId: String(payout._id) }],
      ["getConversationMessages", { conversationId: String(conversation._id) }],
      ["sendMessage", { conversationId: String(conversation._id), body: "Attempted access" }],
    ] as const;

    for (const [action, input] of calls) {
      const response = await request(app).post("/api/rpc").set(headers).send({ action, input });
      const concealedResource = action === "getConversationMessages" || action === "sendMessage";
      expect(response.status, action).toBe(concealedResource ? 404 : 403);
      expect(response.body.error.code, action).toBe(concealedResource ? "not_found" : "forbidden");
    }

    const attemptedEdit = await request(app).post("/api/rpc").set(headers).send({
      action: "updateArtistProfile",
      input: { profileId: String(profileB._id), displayName: "Compromised" },
    });
    expect(attemptedEdit.status).toBe(400);

    const unchangedProfile = await ArtistProfileModel.findById(profileB._id).lean().exec();
    expect(unchangedProfile?.displayName).toBe("Artist B");
  });

  it("returns a public artist projection without private account or moderation fields", async () => {
    const [user, client] = await Promise.all([
      seedUser({
        clerkUserId: "rpc-public-artist",
        email: "private-contact@example.test",
        roles: ["artist"],
      }),
      seedUser({
        clerkUserId: "rpc-public-client",
        email: "private-client@example.test",
        roles: ["client"],
      }),
    ]);
    const profile = await ArtistProfileModel.create({
      userId: user._id,
      slug: "rpc-public-artist",
      displayName: "Public Artist",
      primaryCategory: "music-and-bands",
      city: "Mumbai",
      status: "published",
      publishedAt: new Date(),
      quickAnswers: { privateNote: "must-not-leak" },
    });
    await GigModel.create({
      clientId: client._id,
      title: "Public gig",
      category: "music-and-bands",
      description: "A public gig without contact details",
      city: "Mumbai",
      venueType: "indoor",
      eventDate: "2027-01-01",
      startTime: "09:00",
      durationHours: 2,
      budgetMinPaise: 10_000,
      budgetMaxPaise: 20_000,
      status: "open",
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1_000),
    });
    const listedGigs = await GigModel.find({ status: "open", expiresAt: trusted({ $gt: new Date() }) }).lean().exec();
    const activeClients = await UserModel.find({
      _id: trusted({ $in: listedGigs.map((gig) => gig.clientId) }),
      status: "active",
    }).select("_id").lean().exec();
    expect(listedGigs).toHaveLength(1);
    expect(activeClients.map((activeClient) => String(activeClient._id))).toContain(String(client._id));
    const response = await request(app).post("/api/rpc").send({
      action: "getPublicArtistProfile",
      input: { profileId: String(profile._id) },
    });
    const serialized = JSON.stringify(response.body.data);

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ slug: "rpc-public-artist", displayName: "Public Artist" });
    expect(serialized).not.toContain("private-contact@example.test");
    expect(serialized).not.toContain("must-not-leak");
    expect(serialized).not.toContain("quickAnswers");
    expect(serialized).not.toContain("strikes");
    expect(serialized).not.toContain("payout");
    expect(response.body.data.phone).toBeUndefined();

    const gigsResponse = await request(app).post("/api/rpc")
      .set(fakeAuth.authenticate("rpc-public-artist"))
      .send({
      action: "listOpenGigs",
      input: {},
    });
    expect(gigsResponse.status).toBe(200);
    expect(gigsResponse.body.data.items).toHaveLength(1);
    expect(JSON.stringify(gigsResponse.body.data.items)).not.toContain("private-client@example.test");
  });

  it("limits writes to 20 requests per user per minute", async () => {
    await seedUser({ clerkUserId: "rpc-rate-limited", roles: ["client"] });
    const headers = fakeAuth.authenticate("rpc-rate-limited");
    const responses = [];

    for (let index = 0; index < 21; index += 1) {
      responses.push(await request(app).post("/api/rpc").set(headers).send({
        action: "updateAccount",
        input: { name: "Rate Limit User" },
      }));
    }

    expect(responses.slice(0, 20).every((response) => response.status === 200)).toBe(true);
    expect(responses[20]?.status).toBe(429);
    expect(responses[20]?.body.error.code).toBe("rate_limited");
  });
});

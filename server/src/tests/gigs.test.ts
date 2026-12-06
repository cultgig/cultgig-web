import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import { addCalendarDays, istDateOnly } from "../../../src/domain/availability";
import { currentLegalConsent } from "../../../src/domain/legalVersions";
import { computeBookingFees } from "../../../src/domain/fees";
import {
  ApplicationModel,
  ArtistProfileModel,
  BookingModel,
  ConversationModel,
  GigModel,
  MessageModel,
  NotificationModel,
} from "../models/Marketplace";
import { UserModel } from "../models/User";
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

  async function setupClient(clerkUserId = "posting-client") {
    const user = await seedUser({
      clerkUserId,
      email: `${clerkUserId}@private.test`,
      roles: ["client"],
      name: "Posting Client",
    });
    const legal = currentLegalConsent(true);
    await UserModel.updateOne({ _id: user._id }, {
      $set: {
        activeRole: "client",
        "onboarding.client.step": 5,
        "onboarding.client.completedAt": new Date(),
        "clientProfile.displayName": "Posting Client",
        "clientProfile.clientType": "individual",
        "clientProfile.city": "Mumbai",
        "clientProfile.state": "Maharashtra",
        "clientProfile.completedAt": new Date(),
        "consents.termsVersion": legal.termsVersion,
        "consents.privacyVersion": legal.privacyVersion,
        "consents.termsAt": new Date(),
        "consents.privacyAt": new Date(),
        "consents.adultConfirmedAt": new Date(),
      },
    }).exec();
    return { user, headers: fakeAuth.authenticate(clerkUserId) };
  }

  const validPatch = (overrides: Record<string, unknown> = {}) => ({
    title: "Live acoustic band for a family celebration",
    description: "We are hosting a warm evening celebration and would love live acoustic music for our guests.",
    category: "music-and-bands",
    city: "Mumbai",
    venueType: "indoor",
    eventDate: addCalendarDays(istDateOnly(new Date()), 2),
    startTime: "18:30",
    durationHours: 3,
    budgetMinPaise: 500_000,
    budgetMaxPaise: 500_000,
    ...overrides,
  });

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

  describe("client gig posting", () => {
    it("saves partial drafts and publishes at the exact two-day and equal-budget boundaries", async () => {
      const { headers } = await setupClient();
      const draft = await request(app).post("/api/rpc").set(headers).send({
        action: "saveGig",
        input: { patch: { title: "A draft title" } },
      });
      expect(draft.status).toBe(200);
      expect(draft.body.data.status).toBe("draft");

      const filled = await request(app).post("/api/rpc").set(headers).send({
        action: "saveGig",
        input: { gigId: draft.body.data.id, patch: validPatch() },
      });
      expect(filled.status).toBe(200);
      const published = await request(app).post("/api/rpc").set(headers).send({
        action: "publishGig",
        input: { gigId: draft.body.data.id },
      });

      expect(published.status, JSON.stringify(published.body)).toBe(200);
      expect(published.body.data).toMatchObject({ status: "open", budgetMinPaise: 500_000, budgetMaxPaise: 500_000 });
      expect(published.body.data.publishedAt).toBeTruthy();
      expect(published.body.data.expiresAt).toBeTruthy();
    });

    it("reports missing publish fields and rejects an over-wide budget range", async () => {
      const { headers } = await setupClient("posting-validation-client");
      const draft = await request(app).post("/api/rpc").set(headers).send({
        action: "saveGig",
        input: { patch: { title: "Incomplete draft" } },
      });
      const missing = await request(app).post("/api/rpc").set(headers).send({
        action: "publishGig",
        input: { gigId: draft.body.data.id },
      });
      expect(missing.body.error.code).toBe("invalid_input");
      expect(missing.body.error.message).toMatch(/Description|description/);

      const invalid = await request(app).post("/api/rpc").set(headers).send({
        action: "saveGig",
        input: { patch: validPatch({ budgetMinPaise: 500_000, budgetMaxPaise: 5_000_001 }) },
      });
      expect(invalid.body.error.code).toBe("invalid_input");
    });

    it("reports each required field in the publish gate", async () => {
      const { headers } = await setupClient("posting-field-gate-client");
      const cases = [
        ["title", /Title/i],
        ["description", /Description/i],
        ["category", /Category/i],
        ["city", /City/i],
        ["eventDate", /Event date/i],
        ["durationHours", /Duration hours/i],
        ["budgetMinPaise", /Budget min/i],
        ["budgetMaxPaise", /Budget max/i],
      ] as const;
      for (const [missingField, expected] of cases) {
        const patch: Record<string, unknown> = validPatch();
        delete patch[missingField];
        const draft = await request(app).post("/api/rpc").set(headers).send({
          action: "saveGig",
          input: { patch },
        });
        const response = await request(app).post("/api/rpc").set(headers).send({
          action: "publishGig",
          input: { gigId: draft.body.data.id },
        });
        expect(response.body.error.code, missingField).toBe("invalid_input");
        expect(response.body.error.message, missingField).toMatch(expected);
      }
    });

    it("rejects dates sooner than two days, contact details, and non-owner writes", async () => {
      const owner = await setupClient("posting-mask-owner");
      const other = await setupClient("posting-mask-other");
      const tooSoon = await request(app).post("/api/rpc").set(owner.headers).send({
        action: "saveGig",
        input: { patch: validPatch({ eventDate: addCalendarDays(istDateOnly(new Date()), 1) }) },
      });
      expect(tooSoon.body.error.code).toBe("invalid_input");

      const masked = await request(app).post("/api/rpc").set(owner.headers).send({
        action: "saveGig",
        input: { patch: validPatch({ description: "Call me at 9876543210 for the event details." }) },
      });
      expect(masked.body.error.message).toMatch(/keep contact details out/i);

      const draft = await request(app).post("/api/rpc").set(owner.headers).send({
        action: "saveGig",
        input: { patch: { title: "Owner draft" } },
      });
      const idor = await request(app).post("/api/rpc").set(other.headers).send({
        action: "saveGig",
        input: { gigId: draft.body.data.id, patch: { title: "Changed by another user" } },
      });
      expect(idor.body.error.code).toBe("not_found");
    });

    it("blocks category/date edits after an application and enforces the open-gig cap", async () => {
      const { user, headers } = await setupClient("posting-cap-client");
      const gig = await createGig(user._id, { status: "open" });
      const artistUser = await seedUser({ clerkUserId: "posting-cap-artist", roles: ["artist"] });
      const artist = await ArtistProfileModel.create({
        userId: artistUser._id,
        slug: "posting-cap-artist",
        displayName: "Applying Artist",
        primaryCategory: "music-and-bands",
        city: "Mumbai",
        status: "published",
      });
      await ApplicationModel.create({ gigId: gig._id, artistId: artist._id, status: "submitted", quotePaise: 500_000 });
      const blockedEdit = await request(app).post("/api/rpc").set(headers).send({
        action: "saveGig",
        input: { gigId: String(gig._id), patch: { category: "mehendi-artists" } },
      });
      expect(blockedEdit.body.error.code).toBe("invalid_transition");
      expect(blockedEdit.body.error.message).toMatch(/close this gig and post a new one/i);
      const blockedDate = await request(app).post("/api/rpc").set(headers).send({
        action: "saveGig",
        input: { gigId: String(gig._id), patch: { eventDate: addCalendarDays(istDateOnly(new Date()), 5) } },
      });
      expect(blockedDate.body.error.code).toBe("invalid_transition");

      for (let index = 0; index < 4; index += 1) await createGig(user._id, { title: `Existing open gig ${index}` });
      const draft = await request(app).post("/api/rpc").set(headers).send({
        action: "saveGig",
        input: { patch: validPatch() },
      });
      const overLimit = await request(app).post("/api/rpc").set(headers).send({
        action: "publishGig",
        input: { gigId: draft.body.data.id },
      });
      expect(overLimit.body.error.code).toBe("rate_limited");
    });

    it("closes a gig and sends a system message to submitted applicants", async () => {
      const { user, headers } = await setupClient("posting-close-client");
      const gig = await createGig(user._id, { status: "open" });
      const artistUser = await seedUser({ clerkUserId: "posting-close-artist", roles: ["artist"] });
      const artist = await ArtistProfileModel.create({
        userId: artistUser._id,
        slug: "posting-close-artist",
        displayName: "Closing Artist",
        primaryCategory: "music-and-bands",
        city: "Mumbai",
        status: "published",
      });
      const application = await ApplicationModel.create({
        gigId: gig._id,
        artistId: artist._id,
        status: "submitted",
        quotePaise: 500_000,
      });
      const feeSnapshot = computeBookingFees(500_000);
      const booking = await BookingModel.create({
        artistId: artistUser._id,
        clientId: user._id,
        gigId: gig._id,
        applicationId: application._id,
        status: "proposal_received",
        eventDate: gig.eventDate,
        eventTime: gig.startTime,
        city: gig.city,
        agreedPaise: 500_000,
        feeSnapshot,
      });
      await ConversationModel.create({
        participants: [artistUser._id, user._id],
        context: { type: "booking", refId: booking._id },
      });

      const response = await request(app).post("/api/rpc").set(headers).send({
        action: "setGigStatus",
        input: { gigId: String(gig._id), status: "closed" },
      });

      expect(response.status).toBe(200);
      expect(await MessageModel.countDocuments({ kind: "system", body: /closed/ })).toBe(1);
      expect(await NotificationModel.countDocuments({ userId: artistUser._id, type: "system" })).toBe(1);
    });

    it("automatically marks a gig filled when its booking is confirmed", async () => {
      const { user } = await setupClient("posting-filled-client");
      const artistUser = await seedUser({ clerkUserId: "posting-filled-artist", roles: ["artist"] });
      const gig = await createGig(user._id, { status: "open" });
      await BookingModel.create({
        artistId: artistUser._id,
        clientId: user._id,
        gigId: gig._id,
        status: "confirmed",
        eventDate: gig.eventDate,
        eventTime: gig.startTime,
        city: gig.city,
        agreedPaise: 500_000,
        feeSnapshot: computeBookingFees(500_000),
      });

      expect((await GigModel.findById(gig._id).lean().exec())?.status).toBe("filled");
    });
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import { computeBookingFees } from "../../../src/domain/fees";
import { ArtistProfileModel, BookingModel, ServiceModel } from "../models/Marketplace";
import {
  clearCollections,
  createFakeAuthSession,
  seedUser,
  startTestDatabase,
  stopTestDatabase,
} from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });

async function rpc(action: string, input: unknown, headers: { Authorization: string }) {
  return request(app).post("/api/rpc").set(headers).send({ action, input });
}

async function createArtist(clerkUserId: string) {
  const user = await seedUser({ clerkUserId, roles: ["artist"] });
  const headers = fakeAuth.authenticate(clerkUserId);
  const profile = await ArtistProfileModel.create({
    userId: user._id,
    slug: clerkUserId.replaceAll("_", "-"),
    displayName: "Service Artist",
    primaryCategory: "music-and-bands",
    city: "Mumbai",
  });
  return { user, profile, headers };
}

function serviceInput(overrides: Record<string, unknown> = {}) {
  return {
    title: "Live music set",
    description: "A live performance at your event.",
    category: "music-and-bands",
    basePricePaise: 250_000,
    unit: "per_event",
    inclusions: ["Two performance sets", "Sound check"],
    addOns: [{ title: "Extra performance hour", pricePaise: 50_000 }],
    travelFeePaise: 0,
    ...overrides,
  };
}

describe("artist services", () => {
  beforeAll(startTestDatabase);
  beforeEach(clearCollections);
  afterAll(stopTestDatabase);

  it("enforces whole-paise price bounds of ₹100 through ₹1 crore", async () => {
    const artist = await createArtist("service-price-bounds");
    for (const invalidPrice of [9_999, 1_000_000_001, 25_000.5, "25000"]) {
      const response = await rpc("createService", serviceInput({ basePricePaise: invalidPrice }), artist.headers);
      expect(response.status, String(invalidPrice)).toBe(400);
    }

    const minimum = await rpc("createService", serviceInput({ basePricePaise: 10_000 }), artist.headers);
    expect(minimum.status).toBe(200);
    const maximum = await rpc("createService", serviceInput({ basePricePaise: 1_000_000_000 }), artist.headers);
    expect(maximum.status).toBe(200);
  });

  it("limits each artist to eight services", async () => {
    const artist = await createArtist("service-limit");
    for (let index = 0; index < 8; index += 1) {
      const response = await rpc("createService", serviceInput({ title: `Service number ${index}` }), artist.headers);
      expect(response.status).toBe(200);
    }
    const overflow = await rpc("createService", serviceInput({ title: "Ninth service" }), artist.headers);
    expect(overflow.status).toBe(400);
    expect(overflow.body.error.code).toBe("invalid_input");
  });

  it("rejects foreign service edits and ignores a client-sent advance percentage", async () => {
    const [owner, attacker] = await Promise.all([
      createArtist("service-owner"),
      createArtist("service-attacker"),
    ]);
    const created = await rpc("createService", serviceInput({ advancePercent: 1 }), owner.headers);
    expect(created.status).toBe(200);
    const serviceId = created.body.data.id as string;
    const stored = await ServiceModel.findById(serviceId).lean().exec();
    expect(stored).not.toHaveProperty("advancePercent");
    expect(created.body.data).not.toHaveProperty("advancePercent");

    const foreignEdit = await rpc("updateService", {
      serviceId,
      patch: { title: "Hijacked service" },
    }, attacker.headers);
    expect(foreignEdit.status).toBe(403);
    const unchanged = await ServiceModel.findById(serviceId).lean().exec();
    expect(unchanged?.title).toBe("Live music set");
  });

  it("validates hourly minimums and collection limits", async () => {
    const artist = await createArtist("service-validation");
    const noMinimum = await rpc("createService", serviceInput({
      unit: "per_hour",
      minHours: 0,
      inclusions: Array.from({ length: 9 }, (_, index) => `Included ${index}`),
    }), artist.headers);
    expect(noMinimum.status).toBe(400);

    const valid = await rpc("createService", serviceInput({
      unit: "per_hour",
      minHours: 1,
      inclusions: Array.from({ length: 8 }, (_, index) => `Included ${index}`),
    }), artist.headers);
    expect(valid.status).toBe(200);
  });

  it("deactivates instead of deleting a service referenced by a live booking", async () => {
    const artist = await createArtist("service-live-booking");
    const client = await seedUser({ clerkUserId: "service-live-client", roles: ["client"] });
    const created = await rpc("createService", serviceInput(), artist.headers);
    const serviceId = created.body.data.id as string;
    const fees = computeBookingFees(250_000);
    await BookingModel.create({
      artistId: artist.user._id,
      clientId: client._id,
      serviceId,
      status: "awaiting_payment",
      eventDate: "2027-01-01",
      eventTime: "15:30",
      eventStartsAt: new Date("2027-01-01T10:00:00.000Z"),
      city: "Mumbai",
      agreedPaise: fees.agreedPaise,
      feeSnapshot: {
        clientFeePaise: fees.clientFeePaise,
        clientTotalPaise: fees.clientTotalPaise,
        artistCommissionPaise: fees.artistCommissionPaise,
        artistPayoutPaise: fees.artistPayoutPaise,
        cultgigRevenuePaise: fees.cultgigRevenuePaise,
      },
    });

    const deleted = await rpc("deleteService", { serviceId }, artist.headers);
    expect(deleted.status).toBe(200);
    expect(deleted.body.data).toEqual({ deactivated: true });
    expect(await ServiceModel.exists({ _id: serviceId, isActive: false })).toBeTruthy();
  });
});

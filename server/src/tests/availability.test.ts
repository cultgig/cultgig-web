import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import { ArtistProfileModel, BlockedDateModel } from "../models/Marketplace";
import {
  clearCollections,
  createFakeAuthSession,
  seedUser,
  startTestDatabase,
  stopTestDatabase,
} from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });

async function rpc(action: string, input: unknown, headers?: { Authorization: string }) {
  const call = request(app).post("/api/rpc").send({ action, input });
  return headers ? call.set(headers) : call;
}

async function createArtist(clerkUserId: string, status: "draft" | "published" = "draft") {
  const user = await seedUser({ clerkUserId, roles: ["artist"] });
  const headers = fakeAuth.authenticate(clerkUserId);
  const profile = await ArtistProfileModel.create({
    userId: user._id,
    slug: clerkUserId.replaceAll("_", "-"),
    displayName: "Availability Artist",
    primaryCategory: "music-and-bands",
    city: "Mumbai",
    status,
  });
  return { user, profile, headers };
}

describe("artist availability RPC", () => {
  beforeAll(startTestDatabase);
  beforeEach(clearCollections);
  afterAll(stopTestDatabase);

  it("prevents manually removing a booking or hold block", async () => {
    const artist = await createArtist("availability-protected");
    await BlockedDateModel.create([
      { artistId: artist.profile._id, date: "2027-02-10", reason: "booking" },
      { artistId: artist.profile._id, date: "2027-02-11", reason: "hold" },
    ]);

    const response = await rpc("unblockDates", { dates: ["2027-02-10", "2027-02-11"] }, artist.headers);
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("forbidden");
    expect(await BlockedDateModel.exists({ artistId: artist.profile._id, date: "2027-02-10", reason: "booking" })).toBeTruthy();
    expect(await BlockedDateModel.exists({ artistId: artist.profile._id, date: "2027-02-11", reason: "hold" })).toBeTruthy();
  });

  it("accepts manual blocks and caps block requests at 62 dates", async () => {
    const artist = await createArtist("availability-manual");
    const blocked = await rpc("blockDates", { dates: ["2027-02-10", "2027-02-11"], reason: "Time off" }, artist.headers);
    expect(blocked.status).toBe(200);
    expect(await BlockedDateModel.countDocuments({ artistId: artist.profile._id, reason: "manual" })).toBe(2);
    const unblocked = await rpc("unblockDates", { dates: ["2027-02-10"] }, artist.headers);
    expect(unblocked.status).toBe(200);
    expect(await BlockedDateModel.countDocuments({ artistId: artist.profile._id, reason: "manual" })).toBe(1);

    const dates = Array.from({ length: 63 }, (_, index) => {
      const date = new Date(Date.UTC(2027, 0, index + 1));
      return date.toISOString().slice(0, 10);
    });
    const tooMany = await rpc("blockDates", { dates }, artist.headers);
    expect(tooMany.status).toBe(400);
  });

  it("limits availability ranges to at most 366 calendar dates", async () => {
    const artist = await createArtist("availability-range");
    const valid = await rpc("getMyAvailability", { from: "2027-01-01", to: "2028-01-01" }, artist.headers);
    expect(valid.status).toBe(200);
    expect(valid.body.data.dates).toHaveLength(366);

    const tooLong = await rpc("getMyAvailability", { from: "2027-01-01", to: "2028-01-02" }, artist.headers);
    expect(tooLong.status).toBe(400);
  });

  it("requires authentication for private availability and returns no public reasons", async () => {
    const artist = await createArtist("availability-public", "published");
    const privateResponse = await rpc("getMyAvailability", { from: "2027-01-01", to: "2027-01-02" });
    expect(privateResponse.status).toBe(401);

    const publicResponse = await rpc("getPublicAvailability", {
      slug: artist.profile.slug,
      from: "2027-01-01",
      to: "2027-01-02",
    });
    expect(publicResponse.status).toBe(200);
    expect(publicResponse.body.data.dates).toEqual([
      { date: "2027-01-01", available: true },
      { date: "2027-01-02", available: false },
    ]);
  });
});

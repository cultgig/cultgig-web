import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import { ArtistProfileModel } from "../models/Marketplace";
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
const category = "photography-and-videography";

async function rpc(action: string, input: unknown = {}, headers?: { Authorization: string }) {
  let call = request(app).post("/api/rpc").send({ action, input });
  if (headers) call = call.set(headers);
  return call;
}

async function createArtist(clerkUserId: string, slug: string, status: "draft" | "published" = "draft") {
  const user = await seedUser({
    clerkUserId,
    email: `${clerkUserId}@example.test`,
    name: `Name ${clerkUserId}`,
    roles: ["artist"],
  });
  const headers = fakeAuth.authenticate(clerkUserId);
  const profile = await ArtistProfileModel.create({
    userId: user._id,
    slug,
    status,
    displayName: `Name ${clerkUserId}`,
    primaryCategory: category,
    city: "Mumbai",
    quickAnswers: {
      workStyle: "solo",
      goal: "more_bookings",
      eventSpecialties: ["wedding"],
      styles: ["candid"],
    },
  });
  return { headers, profile, user };
}

describe("artist profile actions", () => {
  beforeAll(startTestDatabase);
  beforeEach(clearCollections);
  afterAll(stopTestDatabase);

  it("reports every missing publish requirement with the editor route", async () => {
    const { headers } = await createArtist("profile-gate", "profile-gate");
    const response = await rpc("getMyArtistProfile", {}, headers);

    expect(response.status).toBe(200);
    expect(response.body.data.publishGate.missing).toEqual([
      { item: "Profile photo", screen: "/artist/profile/edit#photo" },
      { item: "Tagline", screen: "/artist/profile/edit#tagline" },
      { item: "Bio of at least 80 characters", screen: "/artist/profile/edit#bio" },
      { item: "At least 3 active portfolio items", screen: "/artist/portfolio" },
      { item: "At least 1 active service with a price", screen: "/artist/services" },
      { item: "Terms and privacy acceptance", screen: "/artist/profile/edit#terms" },
    ]);
  });

  it("rejects reserved slugs and prevents edits from crossing profile ownership", async () => {
    const ownerA = await createArtist("profile-owner-a", "profile-owner-a");
    const ownerB = await createArtist("profile-owner-b", "profile-owner-b");

    const reserved = await rpc("checkSlug", { slug: "admin" }, ownerA.headers);
    expect(reserved.status).toBe(200);
    expect(reserved.body.data.available).toBe(false);

    const forged = await rpc("saveArtistProfile", { displayName: "Changed", profileId: String(ownerB.profile._id) }, ownerA.headers);
    expect(forged.status).toBe(400);

    const save = await rpc("saveArtistProfile", { displayName: "Owner A Updated" }, ownerA.headers);
    expect(save.status).toBe(200);
    const [profileA, profileB] = await Promise.all([
      ArtistProfileModel.findById(ownerA.profile._id).lean().exec(),
      ArtistProfileModel.findById(ownerB.profile._id).lean().exec(),
    ]);
    expect(profileA?.displayName).toBe("Owner A Updated");
    expect(profileB?.displayName).toBe("Name profile-owner-b");
  });

  it("returns a public projection without account, moderation, or raw onboarding fields", async () => {
    const { profile } = await createArtist("profile-public", "profile-public", "published");
    const response = await rpc("getPublicArtist", { slug: profile.slug });

    expect(response.status).toBe(200);
    expect(response.body.data.artist).toMatchObject({
      slug: "profile-public",
      displayName: "Name profile-public",
      specialties: expect.arrayContaining(["Candid"]),
      eventSpecialtyChips: expect.arrayContaining(["Wedding"]),
    });
    for (const privateKey of ["ownerUserId", "email", "status", "quickAnswers", "tattooHygieneConfirmedAt", "publishGate"]) {
      expect(response.body.data.artist).not.toHaveProperty(privateKey);
    }
    expect(JSON.stringify(response.body.data.artist)).not.toContain("more_bookings");
  });

  it("does not expose drafts publicly and unpublishing hides a published profile", async () => {
    const draft = await createArtist("profile-draft", "profile-draft");
    expect((await rpc("getPublicArtist", { slug: "profile-draft" })).status).toBe(404);

    const published = await createArtist("profile-unpublish", "profile-unpublish", "published");
    const changed = await rpc("unpublishProfile", {}, published.headers);
    expect(changed.status).toBe(200);
    expect(changed.body.data.published).toBe(false);
    expect((await rpc("getPublicArtist", { slug: "profile-unpublish" })).status).toBe(404);
    expect(await UserModel.exists({ _id: draft.user._id })).toBeTruthy();
  });
});

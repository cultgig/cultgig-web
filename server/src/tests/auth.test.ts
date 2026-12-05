import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Webhook } from "svix";
import { createApp } from "../app";
import { ArtistProfileModel, BookingModel, MediaAssetModel } from "../models/Marketplace";
import { UserModel } from "../models/User";
import { clearCollections, createFakeAuthSession, seedUser, startTestDatabase, stopTestDatabase } from "./helpers";
import { currentLegalConsent, LEGAL_VERSIONS } from "../../../src/domain/legalVersions.js";

const webhookSecret = `whsec_${Buffer.from("cultgig-test-webhook-secret").toString("base64")}`;
const fakeAuth = createFakeAuthSession();
const app = createApp({
  authDependencies: fakeAuth.authDependencies,
  clerkWebhookSecret: webhookSecret,
});

describe("Clerk authentication and account actions", () => {
  beforeAll(startTestDatabase);
  beforeEach(clearCollections);
  afterAll(stopTestDatabase);

  it("returns 401 for a protected action without a verified session", async () => {
    const response = await request(app).post("/api/rpc").send({ action: "me", input: {} });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({ ok: false, error: { code: "unauthenticated" } });
  });

  it("bootstraps a user from the Clerk profile with no roles", async () => {
    const headers = fakeAuth.authenticate("clerk-bootstrap", {
      email: "bootstrap@example.test",
      name: "Bootstrap User",
      imageUrl: "https://images.example.test/avatar.png",
    });
    const response = await request(app).post("/api/rpc").set(headers).send({ action: "me", input: {} });
    const stored = await UserModel.findOne({ clerkUserId: "clerk-bootstrap" }).lean().exec();

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      clerkUserId: "clerk-bootstrap",
      email: "bootstrap@example.test",
      name: "Bootstrap User",
      roles: [],
    });
    expect(stored?.roles).toEqual([]);
  });

  it("adds an artist role idempotently", async () => {
    const headers = fakeAuth.authenticate("clerk-artist");
    const first = await request(app).post("/api/rpc").set(headers).send({ action: "addRole", input: { role: "artist" } });
    const second = await request(app).post("/api/rpc").set(headers).send({ action: "addRole", input: { role: "artist" } });
    const stored = await UserModel.findOne({ clerkUserId: "clerk-artist" }).lean().exec();

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.data.roles).toEqual(["artist"]);
    expect(stored?.roles).toEqual(["artist"]);
  });

  it("allows switching only to an enabled role", async () => {
    const user = await seedUser({ clerkUserId: "clerk-role-switch", roles: ["artist", "client"] });
    const headers = fakeAuth.authenticate("clerk-role-switch");
    const response = await request(app).post("/api/rpc").set(headers).send({
      action: "setActiveRole",
      input: { role: "artist" },
    });
    const stored = await UserModel.findById(user._id).lean().exec();

    expect(response.status).toBe(200);
    expect(stored?.activeRole).toBe("artist");
  });

  it("rejects admin as a self-service role", async () => {
    const headers = fakeAuth.authenticate("clerk-no-admin");
    const response = await request(app).post("/api/rpc").set(headers).send({ action: "addRole", input: { role: "admin" } });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("invalid_input");
  });

  it("rejects client-supplied authority fields", async () => {
    const headers = fakeAuth.authenticate("clerk-payload-roles");
    const response = await request(app).post("/api/rpc").set(headers).send({
      action: "addRole",
      input: { role: "artist", roles: ["client", "admin"] },
    });
    const stored = await UserModel.findOne({ clerkUserId: "clerk-payload-roles" }).lean().exec();

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("invalid_input");
    expect(stored).toBeNull();
  });

  it("stores the accepted terms versions and timestamps", async () => {
    const headers = fakeAuth.authenticate("clerk-terms");
    const response = await request(app).post("/api/rpc").set(headers).send({
      action: "acceptTerms",
      input: currentLegalConsent(true),
    });

    expect(response.status).toBe(200);
    expect(response.body.data.consents).toMatchObject({
      termsVersion: LEGAL_VERSIONS.terms,
      privacyVersion: LEGAL_VERSIONS.privacy,
      artistAgreementVersion: LEGAL_VERSIONS.artistAgreement,
    });
    expect(response.body.data.consents.termsAt).toBeTruthy();
    expect(response.body.data.consents.privacyAt).toBeTruthy();
    expect(response.body.data.consents.artistAgreementAt).toBeTruthy();
    expect(response.body.data.consents.adultConfirmedAt).toBeTruthy();
  });

  it("rejects stale legal versions and missing adult confirmation", async () => {
    const headers = fakeAuth.authenticate("clerk-stale-terms");
    const stale = await request(app).post("/api/rpc").set(headers).send({
      action: "acceptTerms",
      input: { ...currentLegalConsent(true), termsVersion: "old-version" },
    });
    expect(stale.status).toBe(400);

    const noAdultConfirmation = await request(app).post("/api/rpc").set(headers).send({
      action: "acceptTerms",
      input: currentLegalConsent(false),
    });
    expect(noAdultConfirmation.status).toBe(400);
  });

  it("blocks account deletion while an active booking exists", async () => {
    const user = await seedUser({ clerkUserId: "clerk-active-booking" });
    const headers = fakeAuth.authenticate("clerk-active-booking");
    await BookingModel.create({
      artistId: user._id,
      clientId: user._id,
      eventDate: "2027-01-01",
      eventTime: "14:30",
      eventStartsAt: new Date("2027-01-01T09:00:00.000Z"),
      city: "Mumbai",
      agreedPaise: 10_000,
      feeSnapshot: {
        clientFeePaise: 4_900,
        clientTotalPaise: 14_900,
        artistCommissionPaise: 1_000,
        artistPayoutPaise: 9_000,
        cultgigRevenuePaise: 5_900,
      },
      status: "confirmed",
    });

    const response = await request(app).post("/api/rpc").set(headers).send({ action: "deleteAccount", input: {} });

    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("conflict");
    expect(fakeAuth.deletedClerkUsers).not.toContain("clerk-active-booking");
  });

  it("unpublishes the profile, orphans media, and deletes the Clerk user", async () => {
    const user = await seedUser({ clerkUserId: "clerk-delete-account", roles: ["artist"] });
    const headers = fakeAuth.authenticate("clerk-delete-account");
    const profile = await ArtistProfileModel.create({
      userId: user._id,
      slug: "delete-account-artist",
      displayName: "Artist",
      primaryCategory: "music-and-bands",
      city: "Mumbai",
      status: "published",
      publishedAt: new Date(),
    });
    const asset = await MediaAssetModel.create({
      ownerId: user._id,
      publicId: "cultgig/test-asset",
      purpose: "portfolioImage",
      resourceType: "image",
      bytes: 100,
      mime: "image/jpeg",
      url: "https://res.cloudinary.com/test/image/upload/cultgig/test-asset.jpg",
      status: "linked",
    });

    const response = await request(app).post("/api/rpc").set(headers).send({ action: "deleteAccount", input: {} });
    const [updatedProfile, updatedAsset, updatedUser] = await Promise.all([
      ArtistProfileModel.findById(profile._id).lean().exec(),
      MediaAssetModel.findById(asset._id).lean().exec(),
      UserModel.findById(user._id).lean().exec(),
    ]);

    expect(response.status).toBe(200);
    expect(updatedProfile).toMatchObject({ status: "paused", publishedAt: null });
    expect(updatedAsset?.status).toBe("orphan");
    expect(updatedUser).toMatchObject({ status: "deleted", email: "", name: "", roles: [] });
    expect(fakeAuth.deletedClerkUsers).toContain("clerk-delete-account");
  });

  it("syncs Clerk user.updated profile fields without changing roles", async () => {
    const user = await seedUser({ clerkUserId: "clerk-updated", roles: ["artist"] });
    const body = JSON.stringify({
      type: "user.updated",
      data: {
        id: "clerk-updated",
        first_name: "Updated",
        last_name: "Name",
        image_url: "https://images.example.test/updated.png",
        primary_email_address_id: "email_primary",
        email_addresses: [{ id: "email_primary", email_address: "updated@example.test" }],
      },
    });
    const webhook = new Webhook(webhookSecret);
    const id = "msg_user_updated_1";
    const timestamp = new Date();
    const response = await request(app)
      .post("/webhooks/clerk")
      .set("content-type", "application/json")
      .set({
        "svix-id": id,
        "svix-timestamp": Math.floor(timestamp.getTime() / 1_000).toString(),
        "svix-signature": webhook.sign(id, timestamp, body),
      })
      .send(body);
    const updated = await UserModel.findById(user._id).lean().exec();

    expect(response.status).toBe(200);
    expect(updated).toMatchObject({
      email: "updated@example.test",
      name: "Updated Name",
      avatarUrl: "https://images.example.test/updated.png",
      roles: ["artist"],
    });
  });

  it("anonymizes an account for a verified user.deleted webhook", async () => {
    const user = await seedUser({
      clerkUserId: "clerk-deleted",
      email: "delete-me@example.test",
      name: "Delete Me",
      roles: ["artist"],
    });
    const body = JSON.stringify({ type: "user.deleted", data: { id: "clerk-deleted" } });
    const webhook = new Webhook(webhookSecret);
    const id = "msg_user_deleted_1";
    const timestamp = new Date();
    const headers = {
      "svix-id": id,
      "svix-timestamp": Math.floor(timestamp.getTime() / 1_000).toString(),
      "svix-signature": webhook.sign(id, timestamp, body),
    };

    const response = await request(app)
      .post("/webhooks/clerk")
      .set("content-type", "application/json")
      .set(headers)
      .send(body);
    const anonymized = await UserModel.findById(user._id).lean().exec();

    expect(response.status).toBe(200);
    expect(anonymized).toMatchObject({
      clerkUserId: "clerk-deleted",
      email: "",
      name: "",
      avatarUrl: "",
      roles: [],
      status: "deleted",
    });
  });

  it("rejects a Clerk webhook with an invalid signature as 400", async () => {
    const body = JSON.stringify({ type: "user.deleted", data: { id: "clerk-not-deleted" } });
    const response = await request(app)
      .post("/webhooks/clerk")
      .set("content-type", "application/json")
      .set("svix-id", "msg_bad_signature")
      .set("svix-timestamp", Math.floor(Date.now() / 1_000).toString())
      .set("svix-signature", "v1,invalid")
      .send(body);

    expect(response.status).toBe(400);
    expect(response.body.code).toBe("invalid_input");
  });
});

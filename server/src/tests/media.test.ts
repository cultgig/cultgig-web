import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import { MediaAssetModel } from "../models/Marketplace";
import { createFakeAuthSession, seedUser, clearCollections, startTestDatabase, stopTestDatabase } from "./helpers";
import type { CloudinaryResource, MediaCloudinaryAdapter } from "../modules/media/actions";

const fakeAuth = createFakeAuthSession();
const signParams = vi.fn();
const getResource = vi.fn<MediaCloudinaryAdapter["getResource"]>();
const destroy = vi.fn<MediaCloudinaryAdapter["destroy"]>();
const mediaDependencies: MediaCloudinaryAdapter = {
  cloudName: "test-cloud",
  apiKey: "test-api-key",
  sign: (params) => {
    signParams(params);
    return "test-signature";
  },
  getResource,
  destroy,
};
const app = createApp({
  authDependencies: fakeAuth.authDependencies,
  mediaDependencies,
});

describe("secure media uploads", () => {
  beforeAll(startTestDatabase);
  beforeEach(async () => {
    await clearCollections();
    signParams.mockClear();
    getResource.mockReset();
    destroy.mockReset();
  });
  afterAll(stopTestDatabase);

  async function artist(clerkUserId: string) {
    const user = await seedUser({ clerkUserId, roles: ["artist"] });
    return { user, headers: fakeAuth.authenticate(clerkUserId) };
  }

  it("requires an authenticated session to sign uploads", async () => {
    const response = await request(app).post("/api/media/sign").send({
      purpose: "avatar",
      bytes: 100,
      mime: "image/jpeg",
    });

    expect(response.status).toBe(401);
    expect(response.body.code).toBe("unauthenticated");
  });

  it("rejects unsupported MIME types and oversize files", async () => {
    const { headers } = await artist("clerk-media-validation");
    const wrongMime = await request(app).post("/api/media/sign").set(headers).send({
      purpose: "avatar",
      bytes: 100,
      mime: "image/svg+xml",
    });
    const oversized = await request(app).post("/api/media/sign").set(headers).send({
      purpose: "avatar",
      bytes: 5 * 1024 * 1024 + 1,
      mime: "image/jpeg",
    });

    expect(wrongMime.status).toBe(400);
    expect(oversized.status).toBe(400);
  });

  it("enforces quotas and rejects a client-selected public ID", async () => {
    const { user, headers } = await artist("clerk-media-quota");
    await MediaAssetModel.create({
      ownerId: user._id,
      publicId: "existing-avatar",
      purpose: "avatar",
      resourceType: "image",
      bytes: 100,
      mime: "image/jpeg",
      url: "https://res.cloudinary.com/test/image/upload/existing-avatar.jpg",
      status: "linked",
    });
    const overQuota = await request(app).post("/api/media/sign").set(headers).send({
      purpose: "avatar",
      bytes: 100,
      mime: "image/jpeg",
    });
    const chosenId = await request(app).post("/api/media/sign").set(headers).send({
      purpose: "portfolioImage",
      bytes: 100,
      mime: "image/jpeg",
      publicId: "attacker/selected",
    });

    expect(overQuota.status).toBe(400);
    expect(chosenId.status).toBe(400);
    expect(signParams).toHaveBeenCalledTimes(1);
  });

  it("generates and signs the public ID server-side without exposing the API secret", async () => {
    const { user, headers } = await artist("clerk-media-sign");
    const response = await request(app).post("/api/media/sign").set(headers).send({
      purpose: "portfolioImage",
      bytes: 100,
      mime: "image/jpeg",
    });
    const asset = await MediaAssetModel.findOne({ ownerId: user._id }).lean().exec();

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      signature: "test-signature",
      uploadUrl: "https://api.cloudinary.com/v1_1/test-cloud/image/upload",
    });
    expect(response.body.data.params.public_id).toMatch(
      new RegExp(`^cultgig/test/${user._id}/portfolioImage/`),
    );
    expect(response.body.data.api_secret).toBeUndefined();
    expect(signParams).toHaveBeenCalledWith(response.body.data.params);
    expect(asset).toMatchObject({
      purpose: "portfolioImage",
      status: "pending",
      publicId: response.body.data.params.public_id,
    });
  });

  it("does not allow confirming another user's Cloudinary public ID", async () => {
    const owner = await seedUser({ clerkUserId: "clerk-media-foreign-owner", roles: ["artist"] });
    const { headers } = await artist("clerk-media-foreign-requester");
    await MediaAssetModel.create({
      ownerId: owner._id,
      publicId: "foreign/portfolio",
      purpose: "portfolioImage",
      resourceType: "image",
      bytes: 100,
      mime: "image/jpeg",
      status: "pending",
    });

    const response = await request(app).post("/api/rpc").set(headers).send({
      action: "confirmMedia",
      input: { publicId: "foreign/portfolio" },
    });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("not_found");
    expect(getResource).not.toHaveBeenCalled();
  });

  it("deletes a Cloudinary upload whose confirmed resource exceeds the allowed size", async () => {
    const { user, headers } = await artist("clerk-media-over-limit");
    await MediaAssetModel.create({
      ownerId: user._id,
      publicId: "pending/too-large",
      purpose: "avatar",
      resourceType: "image",
      bytes: 1_000,
      mime: "image/jpeg",
      status: "pending",
    });
    getResource.mockResolvedValue({
      public_id: "pending/too-large",
      resource_type: "image",
      format: "jpg",
      bytes: 6 * 1024 * 1024,
      secure_url: "https://res.cloudinary.com/test/image/upload/pending/too-large.jpg",
    } satisfies CloudinaryResource);

    const response = await request(app).post("/api/rpc").set(headers).send({
      action: "confirmMedia",
      input: { publicId: "pending/too-large" },
    });
    const stored = await MediaAssetModel.findOne({ publicId: "pending/too-large" }).lean().exec();

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("invalid_input");
    expect(destroy).toHaveBeenCalledWith("pending/too-large", "image");
    expect(stored?.status).toBe("deleted");
  });
});

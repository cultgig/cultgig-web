import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import { env } from "../config/env";
import {
  ArtistProfileModel,
  MediaAssetModel,
  PortfolioItemModel,
} from "../models/Marketplace";
import { createFakeAuthSession, clearCollections, seedUser } from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });
let replicaSet: MongoMemoryReplSet;

async function rpc(action: string, input: unknown, headers: { Authorization: string }) {
  return request(app).post("/api/rpc").set(headers).send({ action, input });
}

async function createArtist(clerkUserId: string) {
  const user = await seedUser({ clerkUserId, roles: ["artist"] });
  const headers = fakeAuth.authenticate(clerkUserId);
  const profile = await ArtistProfileModel.create({
    userId: user._id,
    slug: clerkUserId.replaceAll("_", "-"),
    displayName: "Portfolio Artist",
    primaryCategory: "music-and-bands",
    city: "Mumbai",
  });
  return { user, profile, headers };
}

async function addImage(
  userId: Types.ObjectId,
  headers: { Authorization: string },
  publicId: string,
) {
  await MediaAssetModel.create({
    ownerId: userId,
    publicId,
    purpose: "portfolioImage",
    resourceType: "image",
    bytes: 1024,
    mime: "image/jpeg",
    format: "jpg",
    url: `https://res.cloudinary.com/demo/image/upload/${publicId}.jpg`,
    status: "linked",
  });
  return rpc("addPortfolioItem", {
    kind: "image",
    publicId,
    title: publicId,
    caption: "",
    ownershipConfirmed: true,
  }, headers);
}

describe("portfolio RPC actions", () => {
  beforeAll(async () => {
    env.CLOUDINARY_CLOUD_NAME = "demo";
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-portfolio-tests" });
    await Promise.all([PortfolioItemModel.syncIndexes(), MediaAssetModel.syncIndexes()]);
  });
  beforeEach(clearCollections);
  afterAll(async () => {
    await mongoose.disconnect();
    await replicaSet.stop();
  });

  it("enforces the twelve-photo quota and rejects media owned by another user", async () => {
    const [owner, other] = await Promise.all([
      createArtist("portfolio-owner"),
      createArtist("portfolio-other"),
    ]);

    await MediaAssetModel.create({
      ownerId: other.user._id,
      publicId: "foreign-photo",
      purpose: "portfolioImage",
      resourceType: "image",
      bytes: 1024,
      mime: "image/jpeg",
      status: "linked",
      url: "https://res.cloudinary.com/demo/image/upload/foreign-photo.jpg",
    });
    const foreign = await rpc("addPortfolioItem", {
      kind: "image",
      publicId: "foreign-photo",
      title: "Not mine",
      caption: "",
      ownershipConfirmed: true,
    }, owner.headers);
    expect(foreign.status).toBe(403);

    for (let index = 0; index < 12; index += 1) {
      const response = await addImage(owner.user._id, owner.headers, `photo-${index}`);
      expect(response.status).toBe(200);
    }
    const overflow = await addImage(owner.user._id, owner.headers, "photo-overflow");
    expect(overflow.status).toBe(400);
    expect(overflow.body.error.code).toBe("invalid_input");
  });

  it("reorders only owned items and ignores guessed foreign IDs", async () => {
    const [owner, other] = await Promise.all([
      createArtist("portfolio-reorder-owner"),
      createArtist("portfolio-reorder-other"),
    ]);
    const first = await addImage(owner.user._id, owner.headers, "reorder-first");
    const second = await addImage(owner.user._id, owner.headers, "reorder-second");
    const foreign = await addImage(other.user._id, other.headers, "reorder-foreign");
    const firstId = first.body.data.id as string;
    const secondId = second.body.data.id as string;
    const foreignId = foreign.body.data.id as string;

    const response = await rpc("reorderPortfolio", { orderedIds: [foreignId, secondId] }, owner.headers);
    expect(response.status).toBe(200);
    expect(response.body.data.orderedIds).toEqual([secondId, firstId]);
    const ordered = await PortfolioItemModel.find({ artistId: owner.profile._id, status: "active" })
      .sort({ order: 1 })
      .lean()
      .exec();
    expect(ordered.map((item) => item._id.toString())).toEqual([secondId, firstId]);
  });

  it("enforces the link allow-list and stores YouTube poster metadata", async () => {
    const artist = await createArtist("portfolio-links");
    const unsafe = await rpc("addPortfolioItem", {
      kind: "link",
      url: "https://unknown.example/item",
      title: "Unsafe",
      caption: "",
      ownershipConfirmed: true,
    }, artist.headers);
    expect(unsafe.status).toBe(400);

    const valid = await rpc("addPortfolioItem", {
      kind: "link",
      url: "https://youtube.com/watch?v=abcdefghijk",
      title: "Performance",
      caption: "",
      ownershipConfirmed: true,
    }, artist.headers);
    expect(valid.status).toBe(200);
    const item = await PortfolioItemModel.findById(valid.body.data.id).lean().exec();
    expect(item?.kind).toBe("link");
    expect(item?.externalVideoId).toBe("abcdefghijk");
    expect(item?.posterUrl).toBe("https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg");

    for (let index = 0; index < 4; index += 1) {
      const response = await rpc("addPortfolioItem", {
        kind: "link",
        url: `https://vimeo.com/${123456 + index}`,
        title: `Vimeo ${index}`,
        caption: "",
        ownershipConfirmed: true,
      }, artist.headers);
      expect(response.status).toBe(200);
    }
    const overflow = await rpc("addPortfolioItem", {
      kind: "link",
      url: "https://soundcloud.com/artist/track",
      title: "Too many",
      caption: "",
      ownershipConfirmed: true,
    }, artist.headers);
    expect(overflow.status).toBe(400);
    expect(overflow.body.error.code).toBe("invalid_input");
  });

  it("keeps exactly one cover item when a new cover is selected", async () => {
    const artist = await createArtist("portfolio-cover");
    const first = await addImage(artist.user._id, artist.headers, "cover-first");
    const second = await addImage(artist.user._id, artist.headers, "cover-second");
    const response = await rpc("setCoverItem", { itemId: second.body.data.id }, artist.headers);
    expect(response.status).toBe(200);
    const covers = await PortfolioItemModel.find({ artistId: artist.profile._id, isCover: true, status: "active" })
      .lean()
      .exec();
    expect(covers).toHaveLength(1);
    expect(covers[0]?._id.toString()).toBe(second.body.data.id);
    expect(first.body.data.featured).toBe(true);
  });
});

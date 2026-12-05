import { trusted } from "../../lib/db";
import { Types, startSession } from "mongoose";
import { z } from "zod";
import { MEDIA_LIMITS, mediaByteLimit, mediaDurationLimit } from "../../../../src/domain/mediaLimits";
import { parsePortfolioLink } from "../../../../src/domain/portfolioLinks";
import { mediaUrl, cloudinaryVideoPosterUrl } from "../../../../src/domain/mediaUrl";
import type { PortfolioItem as PortfolioItemDto, PortfolioKind } from "../../../../src/types/marketplace";
import { env } from "../../config/env";
import { DomainError } from "../../lib/errors";
import { assertOwns } from "../../lib/ownership";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  ArtistProfileModel,
  MediaAssetModel,
  PortfolioItemModel,
} from "../../models/Marketplace";

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const requiredText = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max);

export const addPortfolioItemInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.enum(["image", "video", "audio"]),
    publicId: requiredText(256),
    title: requiredText(80),
    caption: optionalText(240).default(""),
    ownershipConfirmed: z.literal(true),
  }).strict(),
  z.object({
    kind: z.literal("link"),
    url: requiredText(2_048),
    title: requiredText(80),
    caption: optionalText(240).default(""),
    ownershipConfirmed: z.literal(true),
  }).strict(),
]);

export const updatePortfolioItemInput = z.object({
  itemId: objectId,
  patch: z.object({
    title: requiredText(80).optional(),
    caption: optionalText(240).optional(),
  }).strict().refine((patch) => Object.keys(patch).length > 0),
}).strict();

export const reorderPortfolioInput = z.object({
  orderedIds: z.array(objectId).max(100),
}).strict();

export const setCoverItemInput = z.object({ itemId: objectId }).strict();
export const removePortfolioItemInput = z.object({ itemId: objectId }).strict();

type AddPortfolioItemInput = z.output<typeof addPortfolioItemInput>;
type UpdatePortfolioItemInput = z.output<typeof updatePortfolioItemInput>;

function notFound(): never {
  throw new DomainError("not_found", "The requested portfolio item could not be found.");
}

async function ownedProfile(user: AuthenticatedUser) {
  const profile = await ArtistProfileModel.findOne({
    userId: new Types.ObjectId(user.id),
  }).exec();
  if (!profile) {
    throw new DomainError("not_found", "Your artist profile could not be found.");
  }
  assertOwns({ ownerUserId: profile.userId }, user);
  return profile;
}

async function ownedItem(itemId: string, user: AuthenticatedUser) {
  const item = await PortfolioItemModel.findOne({ _id: itemId, status: "active" }).exec();
  if (!item) notFound();
  const profile = await ArtistProfileModel.findById(item.artistId).exec();
  if (!profile) notFound();
  assertOwns({ ownerUserId: profile.userId }, user);
  return { item, profile };
}

function toPortfolioItem(item: {
  _id: Types.ObjectId;
  kind: string;
  externalVideoId?: string;
  title: string;
  caption?: string;
  url: string;
  publicId?: string;
  posterUrl?: string;
  durationSec?: number | null;
  bytes?: number;
  isCover?: boolean;
}): PortfolioItemDto {
  return {
    id: item._id.toString(),
    type: item.kind as PortfolioKind,
    title: item.title,
    caption: item.caption ?? "",
    mediaUrl: item.url,
    ...(item.externalVideoId ? { videoId: item.externalVideoId } : {}),
    ...(item.publicId ? { publicId: item.publicId } : {}),
    ...(item.posterUrl ? { posterUrl: item.posterUrl } : {}),
    ...(item.durationSec == null ? {} : { durationSec: item.durationSec }),
    ...(typeof item.bytes === "number" ? { bytes: item.bytes } : {}),
    featured: item.isCover === true,
    ownershipConfirmed: false,
  };
}

export async function listMyPortfolio(user: AuthenticatedUser): Promise<PortfolioItemDto[]> {
  const profile = await ownedProfile(user);
  const items = await PortfolioItemModel.find({ artistId: profile._id, status: "active" })
    .sort({ order: 1, createdAt: 1, _id: 1 })
    .exec();
  return items.map(toPortfolioItem);
}

export async function addPortfolioItem(
  user: AuthenticatedUser,
  input: AddPortfolioItemInput,
): Promise<PortfolioItemDto> {
  const profile = await ownedProfile(user);
  let publicId = "";
  let deliveryUrl = "";
  let posterUrl = "";
  let externalVideoId = "";
  let durationSec: number | null = null;
  let bytes = 0;
  let mediaLimit: number | null = null;

  if (input.kind === "link") {
    const parsed = parsePortfolioLink(input.url);
    if (!parsed) {
      throw new DomainError("invalid_input", "Use an https link from YouTube, Vimeo, SoundCloud, Spotify, or Instagram.");
    }
    deliveryUrl = parsed.url;
    externalVideoId = parsed.youtubeVideoId ?? "";
    posterUrl = externalVideoId
      ? `https://i.ytimg.com/vi/${externalVideoId}/hqdefault.jpg`
      : "";
  } else {
    const mediaPurpose = input.kind === "image"
      ? "portfolioImage"
      : input.kind === "video" ? "portfolioVideo" : "portfolioAudio";
    mediaLimit = MEDIA_LIMITS[mediaPurpose].maxFiles;
    const asset = await MediaAssetModel.findOne({
      ownerId: new Types.ObjectId(user.id),
      publicId: input.publicId,
      purpose: mediaPurpose,
      status: "linked",
    }).exec();
    if (!asset || !env.CLOUDINARY_CLOUD_NAME) {
      throw new DomainError("forbidden", "Choose a confirmed upload from your account.");
    }
    if (asset.bytes > mediaByteLimit(mediaPurpose, input.kind)) {
      throw new DomainError("invalid_input", "This upload exceeds the portfolio size limit.");
    }
    const maxDuration = mediaDurationLimit(mediaPurpose, input.kind);
    if (maxDuration !== undefined && (asset.durationSec ?? 0) > maxDuration) {
      throw new DomainError("invalid_input", "This media exceeds the portfolio duration limit.");
    }
    publicId = asset.publicId;
    deliveryUrl = asset.url || mediaUrl(publicId, {
      kind: input.kind,
      ...(input.kind === "image" ? { w: 1080 } : { format: asset.format }),
    }, env.CLOUDINARY_CLOUD_NAME);
    posterUrl = input.kind === "video"
      ? cloudinaryVideoPosterUrl(publicId, env.CLOUDINARY_CLOUD_NAME)
      : "";
    durationSec = asset.durationSec ?? null;
    bytes = asset.bytes;
  }

  const session = await startSession();
  let created: PortfolioItemDto | null = null;
  try {
    await session.withTransaction(async () => {
      if (input.kind === "link") {
        const linkCount = await PortfolioItemModel.countDocuments({
          artistId: profile._id,
          kind: "link",
          status: "active",
        }).session(session).exec();
        if (linkCount >= 5) {
          throw new DomainError("invalid_input", "You can add up to five portfolio links.");
        }
      } else {
        if (mediaLimit === null) {
          throw new DomainError("invalid_input", "The selected media type is not supported.");
        }
        const count = await PortfolioItemModel.countDocuments({
          artistId: profile._id,
          kind: input.kind,
          status: "active",
        }).session(session).exec();
        if (count >= mediaLimit) {
          throw new DomainError("invalid_input", "You have reached the portfolio upload limit for this media type.");
        }
        const alreadyAdded = await PortfolioItemModel.exists({
          artistId: profile._id,
          publicId,
          status: "active",
        }).session(session);
        if (alreadyAdded) {
          throw new DomainError("conflict", "This upload is already in your portfolio.");
        }
      }

      const order = await PortfolioItemModel.countDocuments({
        artistId: profile._id,
        status: "active",
      }).session(session).exec();
      const [item] = await PortfolioItemModel.create([{
        artistId: profile._id,
        kind: input.kind,
        publicId,
        externalVideoId,
        url: deliveryUrl,
        posterUrl,
        durationSec,
        bytes,
        title: input.title,
        caption: input.caption,
        order,
        isCover: order === 0,
        status: "active",
      }], { session });
      created = toPortfolioItem(item);
    });
  } finally {
    await session.endSession();
  }
  if (!created) throw new DomainError("conflict", "The portfolio item could not be saved.");
  return created;
}

export async function updatePortfolioItem(
  user: AuthenticatedUser,
  input: UpdatePortfolioItemInput,
): Promise<PortfolioItemDto> {
  const { item } = await ownedItem(input.itemId, user);
  if (input.patch.title !== undefined) item.title = input.patch.title;
  if (input.patch.caption !== undefined) item.caption = input.patch.caption;
  await item.save();
  return toPortfolioItem(item);
}

export async function reorderPortfolio(
  user: AuthenticatedUser,
  orderedIds: string[],
): Promise<{ orderedIds: string[] }> {
  const profile = await ownedProfile(user);
  const session = await startSession();
  let result: string[] = [];
  try {
    await session.withTransaction(async () => {
      const currentItems = await PortfolioItemModel.find({
        artistId: profile._id,
        status: "active",
      }).sort({ order: 1, _id: 1 }).session(session).exec();
      const byId = new Map(currentItems.map((item) => [item._id.toString(), item]));
      const requestedIds = [...new Set(orderedIds)].filter((id) => byId.has(id));
      const requested = requestedIds.map((id) => byId.get(id)!);
      const remaining = currentItems.filter((item) => !requestedIds.includes(item._id.toString()));
      const reordered = [...requested, ...remaining];
      if (reordered.length) {
        await PortfolioItemModel.bulkWrite(
          reordered.map((item, index) => ({
            updateOne: {
              filter: { _id: item._id, artistId: profile._id, status: "active" },
              update: { $set: { order: index } },
            },
          })),
          { session, ordered: true },
        );
      }
      result = reordered.map((item) => item._id.toString());
    });
  } finally {
    await session.endSession();
  }
  return { orderedIds: result };
}

export async function setCoverItem(
  user: AuthenticatedUser,
  itemId: string,
): Promise<PortfolioItemDto> {
  const { profile } = await ownedItem(itemId, user);
  const session = await startSession();
  let selected: PortfolioItemDto | null = null;
  try {
    await session.withTransaction(async () => {
      const item = await PortfolioItemModel.findOne({
        _id: itemId,
        artistId: profile._id,
        status: "active",
      }).session(session).exec();
      if (!item) notFound();
      await PortfolioItemModel.updateMany(
        { artistId: profile._id, status: "active", isCover: true },
        { $set: { isCover: false } },
        { session },
      ).exec();
      item.isCover = true;
      await item.save({ session });
      selected = toPortfolioItem(item);
    });
  } finally {
    await session.endSession();
  }
  if (!selected) notFound();
  return selected;
}

export async function removePortfolioItem(
  user: AuthenticatedUser,
  itemId: string,
): Promise<{ removed: true }> {
  const { item } = await ownedItem(itemId, user);
  const session = await startSession();
  try {
    await session.withTransaction(async () => {
      const wasCover = item.isCover;
      item.status = "removed";
      item.isCover = false;
      await item.save({ session });
      if (wasCover) {
        const nextCover = await PortfolioItemModel.findOne({
          artistId: item.artistId,
          status: "active",
        }).sort({ order: 1, _id: 1 }).session(session).exec();
        if (nextCover) {
          nextCover.isCover = true;
          await nextCover.save({ session });
        }
      }
      if (item.publicId) {
        const stillReferenced = await PortfolioItemModel.exists({
          publicId: item.publicId,
          status: "active",
          _id: trusted({ $ne: item._id }),
        }).session(session);
        if (!stillReferenced) {
          await MediaAssetModel.updateOne(
            {
              ownerId: new Types.ObjectId(user.id),
              publicId: item.publicId,
              status: "linked",
            },
            { $set: { status: "orphan" } },
            { session },
          ).exec();
        }
      }
    });
  } finally {
    await session.endSession();
  }
  return { removed: true };
}

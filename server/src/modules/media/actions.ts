import { trusted } from "../../lib/db";
import { randomUUID } from "node:crypto";
import { v2 as cloudinary } from "cloudinary";
import { Types } from "mongoose";
import {
  MEDIA_LIMITS,
  mediaAllowedFormats,
  mediaByteLimit,
  mediaDurationLimit,
  mediaKindForMime,
  type MediaKind,
  type MediaPurpose,
} from "../../../../src/domain/mediaLimits";
import { UPLOADS_PAUSED_MESSAGE } from "../../../../src/domain/freeLimits";
import { mediaUrl } from "../../../../src/domain/mediaUrl";
import { env } from "../../config/env";
import { logger } from "../../lib/logger";
import { DomainError } from "../../lib/errors";
import {
  ArtistProfileModel,
  BookingModel,
  ConversationModel,
  MediaAssetModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import type { AuthenticatedUser } from "../../middleware/auth";

export interface CloudinaryResource {
  public_id: string;
  resource_type: string;
  format: string;
  bytes: number;
  secure_url: string;
  duration?: number;
}

export interface MediaCloudinaryAdapter {
  cloudName?: string;
  apiKey?: string;
  sign(params: Record<string, string | number | boolean>): string;
  getResource(publicId: string, resourceType: "image" | "video"): Promise<CloudinaryResource>;
  destroy(publicId: string, resourceType: "image" | "video"): Promise<void>;
  /** Reachability, for the deep health check. */
  ping?(): Promise<unknown>;
  /** Account usage for the staff dashboard. */
  usage?(): Promise<unknown>;
}

export interface MediaSignInput {
  purpose: MediaPurpose;
  bytes: number;
  mime: string;
  contextId?: string;
}

export interface MediaAssetResult {
  publicId: string;
  url: string;
  format?: string;
  posterUrl?: string;
  bytes: number;
  durationSec?: number;
}

export function configuredCloudinary(): MediaCloudinaryAdapter {
  if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
    throw new DomainError("not_configured", "Media uploads are not configured.");
  }
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  return {
    cloudName: env.CLOUDINARY_CLOUD_NAME,
    apiKey: env.CLOUDINARY_API_KEY,
    sign: (params) => cloudinary.utils.api_sign_request(params, env.CLOUDINARY_API_SECRET!),
    getResource: async (publicId, resourceType) => (
      cloudinary.api.resource(publicId, {
        resource_type: resourceType,
        ...(resourceType === "video" ? { media_metadata: true } : {}),
      }) as Promise<CloudinaryResource>
    ),
    // GET /usage on the Admin API: rate limited (500 an hour on Free), so only on demand.
    usage: () => cloudinary.api.usage() as Promise<unknown>,
    ping: () => cloudinary.api.ping() as Promise<unknown>,
    destroy: async (publicId, resourceType) => {
      await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, invalidate: true });
    },
  };
}

const signWindows = new Map<string, { startedAt: number; count: number }>();
const SIGN_WINDOW_MS = 60 * 60 * 1_000;
const MAX_SIGN_REQUESTS_PER_HOUR = 30;

function consumeSignLimit(userId: string, now = Date.now()): boolean {
  if (signWindows.size > 10_000) {
    for (const [id, window] of signWindows) {
      if (now - window.startedAt >= SIGN_WINDOW_MS) signWindows.delete(id);
    }
  }
  const current = signWindows.get(userId);
  const window = !current || now - current.startedAt >= SIGN_WINDOW_MS
    ? { startedAt: now, count: 0 }
    : current;
  if (window.count >= MAX_SIGN_REQUESTS_PER_HOUR) return false;
  window.count += 1;
  signWindows.set(userId, window);
  return true;
}

function requirePurposeRole(user: AuthenticatedUser, purpose: MediaPurpose): void {
  if (purpose === "avatar") {
    if (!user.roles.some((role) => role === "artist" || role === "client")) {
      throw new DomainError("forbidden", "Choose a marketplace role before uploading an avatar.");
    }
    return;
  }
  if (purpose === "chatImage" || purpose === "disputeEvidence") {
    if (!user.roles.some((role) => role === "artist" || role === "client")) {
      throw new DomainError("forbidden", "Choose a marketplace role before uploading media.");
    }
    return;
  }
  if (!user.roles.includes("artist")) {
    throw new DomainError("forbidden", "Only artists can upload profile or portfolio media.");
  }
}

async function validateContext(user: AuthenticatedUser, input: MediaSignInput): Promise<void> {
  if (input.purpose === "chatImage") {
    if (!input.contextId || !Types.ObjectId.isValid(input.contextId)) {
      throw new DomainError("invalid_input", "A conversation is required for chat attachments.");
    }
    const conversation = await ConversationModel.findOne({
      _id: input.contextId,
      participants: new Types.ObjectId(user.id),
    }).select("_id").lean().exec();
    if (!conversation) throw new DomainError("not_found", "Conversation not found.");
    return;
  }
  if (input.purpose === "disputeEvidence") {
    if (!input.contextId || !Types.ObjectId.isValid(input.contextId)) {
      throw new DomainError("invalid_input", "A booking is required for dispute evidence.");
    }
    const booking = await BookingModel.findOne({
      _id: input.contextId,
      $or: [{ artistId: new Types.ObjectId(user.id) }, { clientId: new Types.ObjectId(user.id) }],
      // Evidence is uploaded while writing the dispute, so the booking may not be disputed yet.
      status: trusted({ $in: ["in_progress", "completion_pending", "completed", "disputed"] }),
    }).select("_id").lean().exec();
    if (!booking) throw new DomainError("not_found", "Booking not found.");
    return;
  }
  if (input.contextId !== undefined) {
    throw new DomainError("invalid_input", "This media purpose does not accept a context.");
  }
}

async function linkedProfileAssetToReplace(user: AuthenticatedUser, purpose: MediaPurpose): Promise<string | null> {
  if (purpose !== "avatar" && purpose !== "cover") return null;
  const field = purpose === "avatar" ? "avatar.publicId" : "cover.publicId";
  const profile = await ArtistProfileModel.findOne({ userId: new Types.ObjectId(user.id) })
    .select(field)
    .lean()
    .exec();
  if (profile) {
    const image = purpose === "avatar" ? profile.avatar : profile.cover;
    if (image?.publicId) return image.publicId;
  }
  if (purpose === "avatar") {
    const account = await UserModel.findById(user.id).select("avatarUrl").lean().exec();
    if (account?.avatarUrl) {
      const currentAsset = await MediaAssetModel.findOne({
        ownerId: new Types.ObjectId(user.id),
        purpose,
        url: account.avatarUrl,
        status: "linked",
      }).select("publicId").lean().exec();
      return currentAsset?.publicId ?? null;
    }
  }
  return null;
}

function configuredUploadPreset(): string | undefined {
  return env.CLOUDINARY_UPLOAD_PRESET?.trim() || undefined;
}

export async function signMediaUpload(
  user: AuthenticatedUser,
  input: MediaSignInput,
  adapter?: MediaCloudinaryAdapter,
  now = new Date(),
): Promise<{
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  params: Record<string, string | number | boolean>;
  uploadUrl: string;
}> {
  if (!consumeSignLimit(user.id)) throw new DomainError("rate_limited", "Upload preparation is limited to 30 requests per hour.");
  requirePurposeRole(user, input.purpose);
  await validateContext(user, input);

  const mime = input.mime.trim().toLowerCase();
  const kind = mediaKindForMime(mime);
  const maxBytes = kind ? mediaByteLimit(input.purpose, kind) : 0;
  if (!kind || maxBytes === 0 || input.bytes > maxBytes || input.bytes <= 0) {
    throw new DomainError("invalid_input", "That file type or size isn't allowed for this upload.");
  }

  const query: Record<string, unknown> = {
    ownerId: new Types.ObjectId(user.id),
    purpose: input.purpose,
    status: trusted({ $in: ["pending", "linked"] }),
  };
  if (input.contextId) query.contextId = input.contextId;
  const replacePublicId = await linkedProfileAssetToReplace(user, input.purpose);

  const timestamp = Math.floor(now.getTime() / 1_000);
  const folder = `cultgig/${env.NODE_ENV}/${user.id}/${input.purpose}`;
  const publicId = `${folder}/${randomUUID()}`;
  const params: Record<string, string | number | boolean> = {
    asset_folder: folder,
    overwrite: false,
    public_id: publicId,
    timestamp,
    unique_filename: false,
    use_filename: false,
  };
  const uploadPreset = configuredUploadPreset();
  if (!uploadPreset && env.NODE_ENV !== "test") {
    throw new DomainError(
      "not_configured",
      "Cloudinary uploads require a signed upload preset with allowed formats and a 50 MB maximum file size.",
    );
  }
  if (uploadPreset) params.upload_preset = uploadPreset;
  const resourceType = kind === "image" ? "image" : "video";
  const cloudinaryAdapter = adapter ?? configuredCloudinary();
  const cloudName = cloudinaryAdapter.cloudName ?? env.CLOUDINARY_CLOUD_NAME;
  const apiKey = cloudinaryAdapter.apiKey ?? env.CLOUDINARY_API_KEY;
  if (!cloudName || !apiKey) throw new DomainError("not_configured", "Media uploads are not configured.");
  const signature = cloudinaryAdapter.sign(params);

  await MediaAssetModel.create({
    ownerId: new Types.ObjectId(user.id),
    publicId,
    purpose: input.purpose,
    contextId: input.contextId,
    resourceType,
    bytes: input.bytes,
    mime,
    status: "pending",
  });
  const activeAssets = await MediaAssetModel.find(query).select("publicId").lean().exec();
  const activeCount = activeAssets.filter((asset) => asset.publicId !== replacePublicId).length;
  if (activeCount > MEDIA_LIMITS[input.purpose].maxFiles) {
    await MediaAssetModel.deleteOne({ publicId, ownerId: new Types.ObjectId(user.id), status: "pending" }).exec();
    throw new DomainError("invalid_input", "You've reached the upload limit for this media type.");
  }

  return {
    cloudName,
    apiKey,
    timestamp,
    signature,
    params,
    uploadUrl: `https://api.cloudinary.com/v1_1/${cloudName}/${resourceType}/upload`,
  };
}

function acceptedFormat(mime: string, actualFormat: string): boolean {
  const format = actualFormat.toLowerCase();
  const formatsByMime: Readonly<Record<string, readonly string[]>> = {
    "image/jpeg": ["jpg", "jpeg"],
    "image/png": ["png"],
    "image/webp": ["webp"],
    "video/mp4": ["mp4"],
    "video/quicktime": ["mov"],
    "video/webm": ["webm"],
    "audio/mpeg": ["mp3"],
    "audio/mp4": ["m4a", "mp4"],
    "audio/x-m4a": ["m4a", "mp4"],
    "audio/wav": ["wav"],
    "audio/x-wav": ["wav"],
    "audio/wave": ["wav"],
  };
  return formatsByMime[mime]?.includes(format) ?? false;
}

export async function confirmMediaUpload(
  user: AuthenticatedUser,
  publicId: string,
  adapter?: MediaCloudinaryAdapter,
): Promise<MediaAssetResult> {
  const asset = await MediaAssetModel.findOne({
    publicId,
    ownerId: new Types.ObjectId(user.id),
    status: trusted({ $in: ["pending", "linked"] }),
  }).exec();
  if (!asset) throw new DomainError("not_found", "Media upload not found.");
  if (asset.status === "linked" && asset.url) {
    return {
      publicId: asset.publicId,
      url: asset.url,
      ...(asset.format ? { format: asset.format } : {}),
      bytes: asset.bytes,
      ...(asset.durationSec === undefined ? {} : { durationSec: asset.durationSec }),
    };
  }

  const cloudinaryAdapter = adapter ?? configuredCloudinary();
  const kind = mediaKindForMime(asset.mime);
  const resourceType = asset.resourceType as "image" | "video";
  const resource = await cloudinaryAdapter.getResource(publicId, resourceType).catch((error: unknown) => {
    // 420 is Cloudinary's rate limit. VERIFY: its docs don't say what an exhausted quota returns.
    const status = Number((error as { error?: { http_code?: unknown }; http_code?: unknown })?.error?.http_code
      ?? (error as { http_code?: unknown })?.http_code);
    if (status === 420 || status === 429 || status >= 500) throw new DomainError("unavailable", UPLOADS_PAUSED_MESSAGE);
    throw error;
  });
  const durationSec = typeof resource.duration === "number" ? resource.duration : undefined;
  const durationLimit = kind ? mediaDurationLimit(asset.purpose as MediaPurpose, kind) : undefined;
  const hasValidDuration = durationLimit === undefined
    || (durationSec !== undefined && durationSec > 0 && durationSec <= durationLimit);
  const valid = Boolean(
    kind
    && mediaByteLimit(asset.purpose as MediaPurpose, kind) > 0
    && resource.public_id === asset.publicId
    && resource.resource_type === resourceType
    && Number.isInteger(resource.bytes)
    && resource.bytes > 0
    && resource.bytes <= mediaByteLimit(asset.purpose as MediaPurpose, kind)
    && acceptedFormat(asset.mime, resource.format)
    && /^https:\/\/res\.cloudinary\.com\//.test(resource.secure_url)
    && hasValidDuration,
  );
  if (!valid || !kind) {
    await cloudinaryAdapter.destroy(publicId, resourceType);
    asset.status = "deleted";
    await asset.save();
    throw new DomainError("invalid_input", "The uploaded file exceeds the allowed format, size, or duration.");
  }

  const cloudName = adapter?.cloudName ?? env.CLOUDINARY_CLOUD_NAME;
  if (!cloudName) throw new DomainError("not_configured", "Media uploads are not configured.");
  asset.bytes = resource.bytes;
  asset.format = resource.format;
  asset.url = mediaUrl(publicId, {
    kind,
    ...(kind === "image" ? { w: 1080 } : { format: resource.format }),
  }, cloudName);
  asset.durationSec = durationSec;
  asset.status = "linked";
  await asset.save();
  return {
    publicId: asset.publicId,
    url: asset.url,
    format: asset.format,
    bytes: asset.bytes,
    ...(asset.durationSec === undefined ? {} : { durationSec: asset.durationSec }),
  };
}

export async function cleanupMediaAssets(
  adapter?: MediaCloudinaryAdapter,
  now = new Date(),
): Promise<number> {
  const expiry = new Date(now.getTime() - 24 * 60 * 60 * 1_000);
  const assets = await MediaAssetModel.find({
    $or: [{ status: "orphan" }, { status: "pending", createdAt: trusted({ $lt: expiry }) }],
  }).sort({ _id: 1 }).limit(200).exec();
  if (!assets.length) return 0;
  // Resolved only when there is work, so an unconfigured Cloudinary isn't an error on every run.
  const cloudinaryAdapter = adapter ?? configuredCloudinary();
  let removed = 0;
  let failed = 0;
  for (const asset of assets) {
    try {
      await cloudinaryAdapter.destroy(asset.publicId, asset.resourceType as "image" | "video");
      asset.status = "deleted";
      await asset.save();
      removed += 1;
    } catch (error) {
      failed += 1;
      logger.error({ assetId: String(asset._id), error: error instanceof Error ? error.message : "Unknown error" }, "Media cleanup item failed.");
    }
  }
  if (failed && !removed) throw new Error(`Media cleanup failed for ${failed} asset(s).`);
  return removed;
}

export function getCloudinaryUploadFormats(purpose: MediaPurpose): readonly string[] {
  return mediaAllowedFormats(purpose);
}

export type { MediaKind, MediaPurpose };

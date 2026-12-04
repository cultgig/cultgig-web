const MB = 1024 * 1024;

export type MediaPurpose =
  | "avatar"
  | "cover"
  | "portfolioImage"
  | "portfolioVideo"
  | "portfolioAudio"
  | "chatImage"
  | "disputeEvidence";
export type MediaKind = "image" | "video" | "audio";
export type MediaWidth = 320 | 640 | 1080;

interface StandardLimit {
  maxFiles: number;
  maxBytes: number;
  maxDurationSec?: number;
  kinds: readonly MediaKind[];
}

interface EvidenceLimit {
  maxFiles: number;
  maxBytesByKind: Partial<Record<MediaKind, number>>;
  maxDurationByKind: Partial<Record<MediaKind, number>>;
  kinds: readonly MediaKind[];
}

// Cloudinary's Free plan has 25 monthly credits and only 1 GB/month of video bandwidth.
export const MEDIA_LIMITS: Record<MediaPurpose, StandardLimit | EvidenceLimit> = {
  avatar: { maxFiles: 1, maxBytes: 5 * MB, kinds: ["image"] },
  cover: { maxFiles: 1, maxBytes: 8 * MB, kinds: ["image"] },
  portfolioImage: { maxFiles: 12, maxBytes: 10 * MB, kinds: ["image"] },
  portfolioVideo: { maxFiles: 3, maxBytes: 50 * MB, maxDurationSec: 60, kinds: ["video"] },
  portfolioAudio: { maxFiles: 3, maxBytes: 8 * MB, maxDurationSec: 180, kinds: ["audio"] },
  chatImage: { maxFiles: 3, maxBytes: 5 * MB, kinds: ["image"] },
  disputeEvidence: {
    maxFiles: 5,
    maxBytesByKind: { image: 10 * MB, video: 50 * MB, audio: 8 * MB },
    maxDurationByKind: { video: 60, audio: 180 },
    kinds: ["image", "video", "audio"],
  },
} as const;

export const MEDIA_WIDTHS: readonly MediaWidth[] = [320, 640, 1080];
export const MAX_IMAGE_EDGE = 2_000;
export const IMAGE_QUALITY = 0.82;

export const MEDIA_MIME_KIND: Readonly<Record<string, MediaKind>> = {
  "image/jpeg": "image",
  "image/png": "image",
  "image/webp": "image",
  "video/mp4": "video",
  "video/quicktime": "video",
  "video/webm": "video",
  "audio/mpeg": "audio",
  "audio/mp4": "audio",
  "audio/x-m4a": "audio",
  "audio/wav": "audio",
  "audio/x-wav": "audio",
  "audio/wave": "audio",
};

export function mediaKindForMime(mime: string): MediaKind | null {
  return MEDIA_MIME_KIND[mime.toLowerCase()] ?? null;
}

export function mediaByteLimit(purpose: MediaPurpose, kind: MediaKind): number {
  const config = MEDIA_LIMITS[purpose];
  if (!config.kinds.includes(kind)) return 0;
  if ("maxBytes" in config) return config.maxBytes;
  return config.maxBytesByKind[kind] ?? 0;
}

export function mediaDurationLimit(purpose: MediaPurpose, kind: MediaKind): number | undefined {
  const config = MEDIA_LIMITS[purpose];
  if (!config.kinds.includes(kind)) return undefined;
  if ("maxDurationByKind" in config) return config.maxDurationByKind[kind];
  return config.maxDurationSec;
}

export function mediaAllowedFormats(purpose: MediaPurpose): readonly string[] {
  return Object.entries(MEDIA_MIME_KIND)
    .filter(([, kind]) => MEDIA_LIMITS[purpose].kinds.includes(kind))
    .map(([mime]) => mime);
}

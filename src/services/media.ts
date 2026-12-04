import { DomainError } from "@/domain/errors";
import {
  IMAGE_QUALITY,
  MAX_IMAGE_EDGE,
  mediaByteLimit,
  mediaDurationLimit,
  mediaKindForMime,
  type MediaKind,
  type MediaPurpose,
} from "@/domain/mediaLimits";
import { parsePortfolioLink } from "@/domain/portfolioLinks";

export function validateMediaFile(file: File, purpose: MediaPurpose): MediaKind {
  const kind = mediaKindForMime(file.type);
  if (!kind || mediaByteLimit(purpose, kind) === 0) {
    throw new DomainError("invalid_input", "Choose a JPG, PNG, WebP, MP4, MOV, WebM, MP3, M4A or WAV file.");
  }
  if (file.size <= 0 || file.size > mediaByteLimit(purpose, kind)) {
    throw new DomainError("invalid_input", `This file is too large for ${purpose.replace(/[A-Z]/g, " $&").toLowerCase()}.`);
  }
  return kind;
}

export function compressImage(file: File, purpose: MediaPurpose = "portfolioImage"): Promise<Blob> {
  const kind = mediaKindForMime(file.type);
  if (kind !== "image") throw new DomainError("invalid_input", "Choose a JPG, PNG or WebP image.");
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    const cleanup = () => URL.revokeObjectURL(url);
    image.onload = () => {
      const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(image.width, image.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext("2d");
      if (!context) {
        cleanup();
        reject(new DomainError("invalid_input", "We couldn't process that image."));
        return;
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      cleanup();
      // Re-encoding removes EXIF metadata, including GPS coordinates.
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new DomainError("invalid_input", "We couldn't process that image."));
        } else if (blob.size > mediaByteLimit(purpose, "image")) {
          reject(new DomainError("invalid_input", "The compressed image is still too large. Choose a smaller image."));
        } else {
          resolve(blob);
        }
      }, "image/jpeg", IMAGE_QUALITY);
    };
    image.onerror = () => {
      cleanup();
      reject(new DomainError("invalid_input", "That file doesn't look like a valid image."));
    };
    image.src = url;
  });
}

export async function readMediaDuration(file: File, kind: "video" | "audio"): Promise<number> {
  const url = URL.createObjectURL(file);
  const element = document.createElement(kind);
  element.preload = "metadata";
  element.hidden = true;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const duration = await new Promise<number>((resolve, reject) => {
      timeoutId = setTimeout(() => reject(new DomainError("invalid_input", "We couldn't read the media duration.")), 15_000);
      element.onloadedmetadata = () => {
        if (timeoutId) clearTimeout(timeoutId);
        resolve(element.duration);
      };
      element.onerror = () => {
        if (timeoutId) clearTimeout(timeoutId);
        reject(new DomainError("invalid_input", "We couldn't read the media duration."));
      };
      element.src = url;
      element.load();
    });
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new DomainError("invalid_input", "We couldn't read the media duration.");
    }
    return duration;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    element.removeAttribute("src");
    element.load();
    URL.revokeObjectURL(url);
  }
}

export function validateDuration(durationSec: number, purpose: MediaPurpose, kind: MediaKind): void {
  const maxDuration = mediaDurationLimit(purpose, kind);
  if (maxDuration !== undefined && durationSec > maxDuration) {
    if (kind === "video") {
      throw new DomainError("invalid_input", "Videos can be up to 60 seconds — trim it or add a YouTube link instead.");
    }
    throw new DomainError("invalid_input", "Audio can be up to 3 minutes.");
  }
}

/** Only https links are accepted for any legacy external-media links. */
export function validateMediaLink(value: string): string {
  const parsed = parsePortfolioLink(value);
  if (!parsed) throw new DomainError("invalid_input", "Use an https link from YouTube, Vimeo, SoundCloud, Spotify, or Instagram.");
  return parsed.url;
}

import { MEDIA_WIDTHS, type MediaKind, type MediaWidth } from "./mediaLimits";

const VIDEO_FORMATS = new Set(["mp4", "mov", "webm", "mp3", "m4a", "wav"]);

function encodedPublicId(publicId: string): string {
  const segments = publicId.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) {
    throw new Error("Invalid Cloudinary public ID.");
  }
  return segments.map(encodeURIComponent).join("/");
}

export function mediaUrl(
  publicId: string,
  options: { kind: MediaKind; w?: MediaWidth; format?: string },
  cloudName: string,
): string {
  if (options.w !== undefined && !MEDIA_WIDTHS.includes(options.w)) {
    throw new Error("Unsupported Cloudinary delivery width.");
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(cloudName)) {
    throw new Error("Cloudinary cloud name is not configured.");
  }
  const assetPath = encodedPublicId(publicId);
  const resourceType = options.kind === "image" ? "image" : "video";
  const transform = options.kind === "image"
    ? `f_auto,q_auto,w_${options.w ?? 1080}`
    : "";
  if (options.kind === "image" && options.format) {
    throw new Error("Image delivery format is selected automatically.");
  }
  if (options.format && options.kind === "video" && !VIDEO_FORMATS.has(options.format)) {
    throw new Error("Unsupported Cloudinary media format.");
  }
  const extension = options.kind === "image" || !options.format ? "" : `.${options.format}`;
  return `https://res.cloudinary.com/${cloudName}/${resourceType}/upload/${transform ? `${transform}/` : ""}${assetPath}${extension}`;
}

/**
 * The same delivery URL at the smallest supported width that covers `width` CSS pixels. Anything
 * that is not one of our image delivery URLs is returned unchanged.
 */
export function resizedImageUrl(url: string, width: number): string {
  const target = MEDIA_WIDTHS.find((candidate) => candidate >= width) ?? Math.max(...MEDIA_WIDTHS);
  return url.replace(
    /^(https:\/\/res\.cloudinary\.com\/[\w-]+\/image\/upload\/f_auto,q_auto,w_)\d+(?=\/)/,
    `$1${target}`,
  );
}

export function cloudinaryVideoPosterUrl(publicId: string, cloudName: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(cloudName)) {
    throw new Error("Cloudinary cloud name is not configured.");
  }
  const assetPath = encodedPublicId(publicId);
  return `https://res.cloudinary.com/${cloudName}/video/upload/so_0,f_jpg,w_640/${assetPath}.jpg`;
}

export type { MediaWidth };

export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

/**
 * The share-preview image for a cover: one fixed 1200x630 crop. Always the same transformation
 * for every artist, so it never adds a new variant per page. JPEG, because some social
 * crawlers cannot read the AVIF or WebP that f_auto may choose.
 */
export function ogImageUrl(publicId: string, cloudName: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(cloudName)) {
    throw new Error("Cloudinary cloud name is not configured.");
  }
  return `https://res.cloudinary.com/${cloudName}/image/upload/c_fill,g_auto,f_jpg,q_auto,w_${OG_IMAGE_WIDTH},h_${OG_IMAGE_HEIGHT}/${encodedPublicId(publicId)}`;
}

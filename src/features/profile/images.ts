import { appConfig } from "@/config/env";
import { mediaUrl } from "@/domain/mediaUrl";
import type { MediaWidth } from "@/domain/mediaLimits";

/** A Cloudinary public ID at one of the allowed widths, or, in demo mode, the plain address as it is. */
export function publicImage(publicId: string, width: MediaWidth): string {
  if (!publicId) return "";
  if (/^https?:\/\//.test(publicId)) return publicId;
  try {
    return mediaUrl(publicId, { kind: "image", w: width }, appConfig.cloudinaryCloudName);
  } catch {
    return "";
  }
}

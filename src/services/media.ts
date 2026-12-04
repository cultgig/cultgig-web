import { DomainError } from "@/domain/errors";
import { appConfig } from "@/config/env";
import { getClerkSessionToken } from "@/features/auth/sessionToken";

/**
 * Portfolio media handling.
 * - Validates type and size before anything is read.
 * - Images are downscaled in the browser (max 1600px, JPEG) so demo storage stays small; production
 *   uploads are validated and signed by the API before going to Cloudinary.
 * - Audio and video are linked (https only) rather than uploaded in demo mode.
 */

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

export function validateImageFile(file: File): void {
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) throw new DomainError("invalid_input", "Use a JPG, PNG or WebP image.");
  if (file.size > MAX_IMAGE_BYTES) throw new DomainError("invalid_input", "Images must be 10 MB or smaller.");
}

export function prepareImage(file: File, maxEdge = 1600, quality = 0.82): Promise<string> {
  validateImageFile(file);
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext("2d");
      URL.revokeObjectURL(url);
      if (!ctx) return reject(new DomainError("invalid_input", "We couldn't process that image."));
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new DomainError("invalid_input", "That file doesn't look like a valid image."));
    };
    img.src = url;
  });
}

export interface UploadedImage {
  publicId: string;
  url: string;
  bytes: number;
}

interface UploadSignatureResponse {
  ok?: boolean;
  data?: {
    apiKey?: string;
    cloudName?: string;
    folder?: string;
    signature?: string;
    timestamp?: number;
  };
}

interface CloudinaryUploadResponse {
  secure_url?: string;
  public_id?: string;
  bytes?: number;
}

export async function uploadProfileImage(file: File): Promise<UploadedImage> {
  validateImageFile(file);
  const token = await getClerkSessionToken();
  if (!token) throw new DomainError("unauthenticated", "Sign in before uploading a profile image.");
  if (!appConfig.apiBaseUrl) throw new DomainError("not_configured", "The media upload service is not configured.");

  const signatureResponse = await fetch(`${appConfig.apiBaseUrl.replace(/\/+$/, "")}/media/upload-signature`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  let signatureBody: UploadSignatureResponse | null = null;
  try {
    signatureBody = await signatureResponse.json() as UploadSignatureResponse;
  } catch {
    signatureBody = null;
  }
  const signature = signatureBody?.data;
  if (
    !signatureResponse.ok
    || !signature?.apiKey
    || !signature.cloudName
    || !signature.folder
    || !signature.signature
    || !signature.timestamp
  ) {
    throw new DomainError("not_configured", "We couldn't prepare a secure image upload. Please try again.");
  }

  const form = new FormData();
  form.append("file", file);
  form.append("api_key", signature.apiKey);
  form.append("folder", signature.folder);
  form.append("timestamp", String(signature.timestamp));
  form.append("signature", signature.signature);
  const uploadResponse = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(signature.cloudName)}/image/upload`,
    { method: "POST", body: form },
  );
  let uploadBody: CloudinaryUploadResponse | null = null;
  try {
    uploadBody = await uploadResponse.json() as CloudinaryUploadResponse;
  } catch {
    uploadBody = null;
  }
  if (
    !uploadResponse.ok
    || typeof uploadBody?.secure_url !== "string"
    || typeof uploadBody.public_id !== "string"
    || typeof uploadBody.bytes !== "number"
  ) {
    throw new DomainError("invalid_input", "We couldn't upload that image. Choose a JPG, PNG or WebP under 10 MB.");
  }
  return {
    publicId: uploadBody.public_id,
    url: uploadBody.secure_url,
    bytes: uploadBody.bytes,
  };
}

/** Only https links are accepted for linked media, so no javascript:/data: URLs reach the page. */
export function validateMediaLink(value: string): string {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:") throw new Error("not https");
    return url.toString();
  } catch {
    throw new DomainError("invalid_input", "Paste a full https:// link to the audio or video.");
  }
}

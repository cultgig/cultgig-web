import { v2 as cloudinary } from "cloudinary";
import { Router } from "express";
import { env } from "../config/env";
import { DomainError } from "../lib/errors";
import { requireAuthenticatedUser } from "../middleware/auth";

export const mediaRouter = Router();

mediaRouter.post("/upload-signature", (request, response, next) => {
  try {
    const userId = requireAuthenticatedUser(request);
    if (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET) {
      throw new DomainError("not_configured", "Media uploads are not configured.");
    }
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    const timestamp = Math.floor(Date.now() / 1_000);
    const params = { folder: `cultgig/${userId}`, timestamp };
    const signature = cloudinary.utils.api_sign_request(params, env.CLOUDINARY_API_SECRET);
    response.json({ ok: true, data: { ...params, signature, apiKey: env.CLOUDINARY_API_KEY, cloudName: env.CLOUDINARY_CLOUD_NAME } });
  } catch (error) {
    next(error);
  }
});

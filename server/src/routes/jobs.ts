import { timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { env } from "../config/env";
import { DomainError } from "../lib/errors";
import { cleanupMediaAssets } from "../modules/media/actions";
import { expireInquiries } from "../modules/inquiries/actions";
import { mediaAdapterForRequest } from "./media";

export const jobsRouter = Router();

jobsRouter.post("/run", async (request, response, next) => {
  const expected = env.CRON_SECRET;
  const supplied = request.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const expectedBuffer = Buffer.from(expected ?? "");
  const suppliedBuffer = Buffer.from(supplied);
  if (!expected || expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
    next(new DomainError("unauthenticated", "A valid cron credential is required."));
    return;
  }
  try {
    const removed = await cleanupMediaAssets(mediaAdapterForRequest(request));
    const inquiriesExpired = await expireInquiries();
    response.json({ ok: true, data: { mediaAssetsRemoved: removed, inquiriesExpired } });
  } catch (error) {
    next(error);
  }
});

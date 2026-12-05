import { Router, type Request } from "express";
import { z } from "zod";
import { DomainError } from "../lib/errors";
import {
  signMediaUpload,
  type MediaCloudinaryAdapter,
} from "../modules/media/actions";
import { UPLOADS_PAUSED_MESSAGE } from "../../../src/domain/freeLimits";
import { mediaCreditsExhausted } from "../modules/limits";
import { requireUser } from "../middleware/auth";
import { limitPerMinute } from "../middleware/rateLimit";

const signInput = z.object({
  purpose: z.enum([
    "avatar",
    "cover",
    "portfolioImage",
    "portfolioVideo",
    "portfolioAudio",
    "chatImage",
    "disputeEvidence",
  ]),
  bytes: z.number().int().positive().max(50 * 1024 * 1024),
  mime: z.string().trim().min(1).max(80),
  contextId: z.string().trim().min(1).max(64).optional(),
}).strict();

export function mediaAdapterForRequest(request: Request): MediaCloudinaryAdapter | undefined {
  return request.app.locals.mediaDependencies as MediaCloudinaryAdapter | undefined;
}

export function createMediaRouter(): Router {
  const router = Router();
  // On top of the 30 signatures an hour each user is allowed (modules/media/actions.ts).
  router.use(limitPerMinute(30));
  router.post("/sign", async (request, response, next) => {
    try {
      const user = await requireUser(request);
      const parsed = signInput.safeParse(request.body);
      if (!parsed.success) throw new DomainError("invalid_input", "The media upload request is invalid.");
      // The app shows its own "uploads paused" state for this code; existing media is unaffected.
      if (mediaCreditsExhausted()) throw new DomainError("unavailable", UPLOADS_PAUSED_MESSAGE);
      const data = await signMediaUpload(
        user,
        parsed.data,
        mediaAdapterForRequest(request),
      );
      response.json({ ok: true, data });
    } catch (error) {
      next(error);
    }
  });
  return router;
}

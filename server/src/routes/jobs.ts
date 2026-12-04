import { createHash, timingSafeEqual } from "node:crypto";
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { env } from "../config/env";
import { DomainError } from "../lib/errors";
import { runDueJobs } from "../modules/jobs";
import { paymentGatewayForRequest } from "../modules/payments/gateway";
import { mediaAdapterForRequest } from "./media";

/** Compare digests so the comparison is constant-time whatever length was sent. */
function isCronSecret(supplied: string): boolean {
  if (!env.CRON_SECRET) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(supplied), digest(env.CRON_SECRET));
}

export function createJobsRouter(run: typeof runDueJobs = runDueJobs): Router {
  const router = Router();
  router.use(rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_request, _response, next) => next(new DomainError("rate_limited", "Too many job requests.")),
  }));
  router.post("/run", async (request, response, next) => {
    if (!isCronSecret(request.get("x-cron-secret") ?? "")) {
      next(new DomainError("unauthenticated", "A valid cron credential is required."));
      return;
    }
    try {
      const summary = await run(new Date(), {
        media: mediaAdapterForRequest(request),
        payments: paymentGatewayForRequest(request),
      });
      response.json({ ok: true, data: summary ?? { skipped: true } });
    } catch (error) {
      next(error);
    }
  });
  return router;
}

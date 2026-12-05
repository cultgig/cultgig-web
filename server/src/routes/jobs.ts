import { Router } from "express";
import { DomainError } from "../lib/errors";
import { limitPerMinute } from "../middleware/rateLimit";
import { runDueJobs } from "../modules/jobs";
import { checkBudgets } from "../modules/limits";
import { paymentGatewayForRequest } from "../modules/payments/gateway";
import { isCronSecret } from "./cronSecret";
import { mediaAdapterForRequest } from "./media";

export function createJobsRouter(run: typeof runDueJobs = runDueJobs): Router {
  const router = Router();
  router.use(limitPerMinute(10, "Too many job requests."));
  router.post("/run", async (request, response, next) => {
    if (!isCronSecret(request.get("x-cron-secret") ?? "")) {
      next(new DomainError("unauthenticated", "A valid cron credential is required."));
      return;
    }
    try {
      // Before the run, so a gap since the last one is still visible.
      await checkBudgets(mediaAdapterForRequest(request));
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

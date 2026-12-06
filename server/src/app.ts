import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./config/env";
import { logger } from "./lib/logger";
import { errorHandler } from "./middleware/errorHandler";
import { clerkAuthMiddleware } from "./middleware/auth";
import { ensureDatabase } from "./middleware/database";
import { createGlobalRateLimit, limitPerMinute } from "./middleware/rateLimit";
import { requestLogger } from "./middleware/requestLogger";
import { DomainError } from "./lib/errors";
import { createHealthRouter } from "./routes/health";
import { createPublicProfilesRouter } from "./routes/publicProfiles";
import { refuseWritesInMaintenance } from "./middleware/maintenance";
import { createJobsRouter } from "./routes/jobs";
import { createPaymentsRouter } from "./routes/payments";
import type { RazorpayGateway } from "./modules/payments/gateway";
import { createOpportunisticSweep, type SweepOptions } from "./modules/jobs/sweep";
import { createMediaRouter } from "./routes/media";
import { createWebhooksRouter } from "./routes/webhooks";
import { rpcRouter } from "./rpc/router";
import type { AuthDependencies } from "./middleware/auth";
import type { MediaCloudinaryAdapter } from "./modules/media/actions";

export function createApp(options: {
  authDependencies?: AuthDependencies;
  clerkWebhookSecret?: string;
  mediaDependencies?: MediaCloudinaryAdapter;
  /** Null switches payments off; leave undefined to build from the environment. */
  paymentGateway?: RazorpayGateway | null;
  razorpayWebhookSecret?: string;
  /** Defaults to on, except under test. */
  opportunisticSweep?: SweepOptions | false;
} = {}) {
  const app = express();
  app.disable("x-powered-by");
  // Behind the host's proxy, the caller's address is in X-Forwarded-For. Trusting more hops than
  // exist would let a caller pick their own address and walk past the rate limits.
  app.set("trust proxy", env.TRUST_PROXY_HOPS);
  app.locals.authDependencies = options.authDependencies;
  app.locals.mediaDependencies = options.mediaDependencies;
  app.locals.paymentGateway = options.paymentGateway;
  app.use(helmet());
  // Before everything that can refuse a request, so every refusal carries a request id.
  app.use(requestLogger(logger));
  // A browser on any other origin is refused and gets no CORS headers at all.
  app.use((request, _response, next) => {
    const origin = request.get("origin");
    next(origin && !env.CORS_ORIGINS.includes(origin) ? new DomainError("forbidden", "This origin is not allowed.") : undefined);
  });
  app.use(cors({
    origin: env.CORS_ORIGINS,
    allowedHeaders: ["Authorization", "Content-Type", "If-None-Match"],
    methods: ["GET", "POST", "OPTIONS"],
    exposedHeaders: ["Retry-After", "X-Request-Id", "ETag"],
  }));
  // Ahead of Clerk, so a sign-in outage doesn't make the server look down.
  app.use("/health", createHealthRouter());
  if (!options.authDependencies) app.use(clerkAuthMiddleware);
  app.use(createGlobalRateLimit());
  app.use(ensureDatabase());
  const sweep = options.opportunisticSweep ?? (env.NODE_ENV === "test" || env.MAINTENANCE_MODE ? false : {});
  if (sweep) app.use(createOpportunisticSweep(sweep));

  app.use(refuseWritesInMaintenance);

  app.use("/webhooks", limitPerMinute(600), express.raw({ type: "application/json", limit: "100kb" }), createWebhooksRouter(options.clerkWebhookSecret, options.razorpayWebhookSecret));

  app.use(express.json({ limit: "100kb" }));
  app.use("/public", createPublicProfilesRouter());
  app.use("/api/rpc", rpcRouter);
  app.use("/payments", createPaymentsRouter());
  app.use("/internal/jobs", createJobsRouter());
  app.use("/api/media", createMediaRouter());

  app.use((_request, _response, next) => {
    next(new DomainError("not_found", "Route not found."));
  });
  app.use(errorHandler);
  return app;
}

export const app = createApp();

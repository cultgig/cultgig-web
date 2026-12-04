import cors from "cors";
import express from "express";
import helmet from "helmet";
import pinoHttp from "pino-http";
import { env } from "./config/env";
import { logger } from "./lib/logger";
import { errorHandler } from "./middleware/errorHandler";
import { clerkAuthMiddleware } from "./middleware/auth";
import { globalRateLimit } from "./middleware/rateLimit";
import { DomainError } from "./lib/errors";
import { healthRouter } from "./routes/health";
import { createJobsRouter } from "./routes/jobs";
import { createPaymentsRouter } from "./routes/payments";
import type { RazorpayGateway } from "./modules/payments/gateway";
import { createOpportunisticSweep, type SweepOptions } from "./modules/jobs/sweep";
import { mediaRouter } from "./routes/media";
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
  app.locals.authDependencies = options.authDependencies;
  app.locals.mediaDependencies = options.mediaDependencies;
  app.locals.paymentGateway = options.paymentGateway;
  if (!options.authDependencies) app.use(clerkAuthMiddleware);
  app.use(helmet());
  app.use(cors({
    origin(origin, callback) {
      if (!origin || env.CORS_ORIGINS.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error("Origin is not allowed by CORS."));
    },
    allowedHeaders: ["Authorization", "Content-Type", "svix-id", "svix-timestamp", "svix-signature", "x-razorpay-signature"],
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  }));
  app.use(pinoHttp({
    logger,
    autoLogging: {
      ignore: (request) => request.url?.startsWith("/api/rpc") ?? false,
    },
  }));
  app.use(globalRateLimit);
  const sweep = options.opportunisticSweep ?? (env.NODE_ENV === "test" ? false : {});
  if (sweep) app.use(createOpportunisticSweep(sweep));

  app.use("/webhooks", express.raw({ type: "application/json", limit: "100kb" }), createWebhooksRouter(options.clerkWebhookSecret, options.razorpayWebhookSecret));

  app.use(express.json({ limit: "100kb" }));
  app.use("/health", healthRouter);
  app.use("/api/rpc", rpcRouter);
  app.use("/payments", createPaymentsRouter());
  app.use("/internal/jobs", createJobsRouter());
  app.use("/api/media", mediaRouter);

  app.use((_request, _response, next) => {
    next(new DomainError("not_found", "Route not found."));
  });
  app.use(errorHandler);
  return app;
}

export const app = createApp();

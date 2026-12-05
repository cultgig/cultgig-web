import { Router } from "express";
import mongoose from "mongoose";
import { env } from "../config/env";
import { DomainError } from "../lib/errors";
import { mongoOps } from "../lib/opsCounter";
import { limitPerMinute } from "../middleware/rateLimit";
import { readQuota } from "../modules/limits";
import { configuredCloudinary } from "../modules/media/actions";
import { isCronSecret } from "./cronSecret";
import { mediaAdapterForRequest } from "./media";

const PING_TIMEOUT_MS = 5_000;

type Check = { ok: boolean; ms?: number; configured?: false };

async function check(ping: () => Promise<unknown>): Promise<Check> {
  const startedAt = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      ping(),
      new Promise((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), PING_TIMEOUT_MS);
      }),
    ]);
    return { ok: true, ms: Date.now() - startedAt };
  } catch {
    // Provider errors can quote account details, so only the outcome is reported.
    return { ok: false, ms: Date.now() - startedAt };
  } finally {
    clearTimeout(timer);
  }
}

export function createHealthRouter(): Router {
  const router = Router();

  // Public and cheap: no database, no third party. The app polls it while the server wakes up.
  router.get("/", limitPerMinute(60), (_request, response) => {
    response.set("Cache-Control", "no-store");
    response.json({ ok: true, time: new Date().toISOString(), maintenance: env.MAINTENANCE_MODE });
  });

  router.get("/deep", limitPerMinute(6), async (request, response, next) => {
    if (!isCronSecret(request.get("x-cron-secret") ?? "")) {
      next(new DomainError("unauthenticated", "A valid cron credential is required."));
      return;
    }
    const adapter = mediaAdapterForRequest(request);
    const cloudinaryConfigured = Boolean(adapter?.ping)
      || (env.NODE_ENV !== "test" && Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET));
    const [database, media] = await Promise.all([
      check(async () => {
        if (mongoose.connection.readyState !== 1) throw new Error("not connected");
        await mongoose.connection.db!.admin().ping();
      }),
      cloudinaryConfigured
        ? check(async () => (adapter ?? configuredCloudinary()).ping!())
        : Promise.resolve<Check>({ ok: false, configured: false }),
    ]);
    const warnings = database.ok ? await readQuota(adapter).then((quota) => quota.warnings, () => []) : [];
    const ok = database.ok && (media.ok || media.configured === false);
    response.set("Cache-Control", "no-store");
    response.status(ok ? 200 : 503).json({
      ok,
      maintenance: env.MAINTENANCE_MODE,
      checks: { database, cloudinary: media },
      warnings,
      peakMongoOpsPerSecond: mongoOps.peak(),
      versions: {
        app: process.env.npm_package_version ?? "unknown",
        commit: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? "unknown",
        node: process.versions.node,
        mongoose: mongoose.version,
      },
      uptimeSeconds: Math.round(process.uptime()),
    });
  });

  return router;
}

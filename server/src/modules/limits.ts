import mongoose from "mongoose";
import { CLOUDINARY_FREE_CREDITS, quotaWarnings, type QuotaWarning } from "../../../src/domain/freeLimits";
import type { AdminQuota } from "../../../src/services/backend/adminTypes";
import { env } from "../config/env";
import { logger } from "../lib/logger";
import { JobRunModel } from "../models/Marketplace";
import { configuredCloudinary, type MediaCloudinaryAdapter } from "./media/actions";
import { getDailyEmailQuota } from "./notifications";

/** The usage endpoint is rate limited and its numbers only change now and then. */
const USAGE_CACHE_MS = 60 * 60 * 1_000;
const REPEAT_WARNING_MS = 60 * 60 * 1_000;

let usageCache: { value: AdminQuota["media"]; at: number } | null = null;
const warnedAt = new Map<string, number>();

export function resetLimitsForTests(): void {
  usageCache = null;
  warnedAt.clear();
}

async function databaseSize(): Promise<AdminQuota["database"]> {
  try {
    const stats = await mongoose.connection.db!.stats();
    return { dataBytes: Number(stats.dataSize), indexBytes: Number(stats.indexSize), storageBytes: Number(stats.storageSize) };
  } catch (error) {
    // Some shared database tiers refuse dbStats.
    logger.warn({ errorName: error instanceof Error ? error.name : "UnknownError" }, "Could not read database size.");
    return null;
  }
}

/**
 * Whichever of these blocks the account reports.
 * VERIFY: Cloudinary's documented sample for GET /usage has `storage`, `bandwidth` and
 * `transformations` but no `credits`. Check a real Free-plan response; until then credits are
 * shown only when present and are never estimated from the other blocks.
 */
export async function mediaUsage(adapter?: MediaCloudinaryAdapter, now = Date.now()): Promise<AdminQuota["media"]> {
  if (usageCache && now - usageCache.at < USAGE_CACHE_MS) return usageCache.value;
  try {
    // Never reach the real service from tests.
    const source = adapter ?? (env.NODE_ENV === "test" ? undefined : configuredCloudinary());
    if (!source?.usage) return null;
    const usage = await source.usage() as Record<string, { usage?: unknown; limit?: unknown; used_percent?: unknown } | undefined>;
    const value = ["credits", "storage", "bandwidth", "transformations"].flatMap((name) => {
      const block = usage[name];
      if (typeof block?.usage !== "number") return [];
      return [{
        name,
        used: block.usage,
        limit: typeof block.limit === "number" ? block.limit : null,
        usedPercent: typeof block.used_percent === "number" ? block.used_percent : null,
      }];
    });
    usageCache = { value, at: now };
    return value;
  } catch {
    logger.warn("Could not read media usage.");
    return null;
  }
}

/** From the last reading only, so signing an upload never waits on the usage API. */
export function mediaCreditsExhausted(now = Date.now()): boolean {
  if (!usageCache || now - usageCache.at >= USAGE_CACHE_MS) return false;
  const credits = usageCache.value?.find((item) => item.name === "credits");
  return Boolean(credits && credits.used >= (credits.limit ?? CLOUDINARY_FREE_CREDITS));
}

function logWarnings(warnings: QuotaWarning[], now: number): void {
  for (const warning of warnings) {
    if (now - (warnedAt.get(warning.code) ?? Number.NEGATIVE_INFINITY) < REPEAT_WARNING_MS) continue;
    warnedAt.set(warning.code, now);
    logger.warn({ quota: warning.code }, warning.message);
  }
}

/** Reads every budget, logs whatever is close to its limit and returns it all. */
export async function readQuota(adapter?: MediaCloudinaryAdapter, now = new Date()): Promise<AdminQuota> {
  const [email, database, media, run] = await Promise.all([
    getDailyEmailQuota(now),
    databaseSize(),
    mediaUsage(adapter, now.valueOf()),
    JobRunModel.findOne({ name: "runDueJobs" }).lean<{ ranAt: Date; summary: Record<string, number | "failed"> }>().exec(),
  ]);
  const credits = media?.find((item) => item.name === "credits");
  const warnings = quotaWarnings({
    databaseDataBytes: database?.dataBytes ?? null,
    emailsToday: email.count,
    emailCap: email.limit,
    mediaCredits: credits ? { used: credits.used, limit: credits.limit } : null,
    jobsLastRanAt: run?.ranAt ?? null,
  }, now);
  logWarnings(warnings, now.valueOf());
  return {
    email,
    database,
    media,
    lastJobRun: run ? { ranAt: run.ranAt.toISOString(), summary: run.summary } : null,
    warnings,
  };
}

/** Run beside the jobs. A failure here must never stop them. */
export async function checkBudgets(adapter?: MediaCloudinaryAdapter): Promise<void> {
  try {
    await readQuota(adapter);
  } catch (error) {
    logger.warn({ errorName: error instanceof Error ? error.name : "UnknownError" }, "Could not check budgets.");
  }
}

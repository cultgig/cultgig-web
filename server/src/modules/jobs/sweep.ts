import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { logger } from "../../lib/logger";
import { checkBudgets } from "../limits";
import { runDueJobs } from "./index";

export interface SweepOptions {
  run?: () => Promise<unknown>;
  isReady?: () => boolean;
  now?: () => number;
  intervalMs?: number;
}

/**
 * A free host can miss scheduled calls, so ordinary traffic also nudges the jobs along: after a
 * response has been sent, at most once per interval per instance, and never awaited.
 */
export function createOpportunisticSweep({
  run = async () => {
    await checkBudgets();
    return runDueJobs();
  },
  isReady = () => mongoose.connection.readyState === 1,
  now = Date.now,
  intervalMs = 60_000,
}: SweepOptions = {}): RequestHandler {
  let lastStartedAt = Number.NEGATIVE_INFINITY;
  return (request, response, next) => {
    // Health pings and the job endpoint itself aren't ordinary traffic.
    const ordinary = request.method !== "OPTIONS" && !/^\/(health|internal)(\/|$)/.test(request.path);
    if (ordinary) {
      response.once("finish", () => {
        const at = now();
        if (at - lastStartedAt < intervalMs || !isReady()) return;
        lastStartedAt = at;
        void run().catch((error: unknown) => {
          logger.error({ error: error instanceof Error ? error.message : "Unknown error" }, "Opportunistic job sweep failed.");
        });
      });
    }
    next();
  };
}

import { MONGO_OPS_WARN_PER_SECOND } from "../../../src/domain/freeLimits";
import { logger } from "./logger";

/**
 * Counts database commands per second, in memory, so a busy spell is noticed before Atlas starts
 * throttling at 100 a second. Approximate: one instance, and Atlas counts bulk writes per document.
 */
export function createOpsCounter({
  threshold = MONGO_OPS_WARN_PER_SECOND,
  now = Date.now,
  warn = (details: { opsPerSecond: number; threshold: number }) => logger.warn(details, "Database operations are near the free-plan rate limit."),
} = {}) {
  let second = 0;
  let count = 0;
  let peak = 0;
  let lastWarnedAt = Number.NEGATIVE_INFINITY;
  return {
    record(): void {
      const at = now();
      const current = Math.floor(at / 1_000);
      if (current !== second) {
        second = current;
        count = 0;
      }
      count += 1;
      peak = Math.max(peak, count);
      // Once a minute is enough to notice; more would only fill the log.
      if (count > threshold && at - lastWarnedAt >= 60_000) {
        lastWarnedAt = at;
        warn({ opsPerSecond: count, threshold });
      }
    },
    /** The busiest second since the process started. */
    peak: () => peak,
  };
}

export const mongoOps = createOpsCounter();

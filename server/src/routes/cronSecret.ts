import { createHash, timingSafeEqual } from "node:crypto";
import { env } from "../config/env";

/** Compare digests so the comparison is constant-time whatever length was sent. */
export function isCronSecret(supplied: string): boolean {
  if (!env.CRON_SECRET) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(supplied), digest(env.CRON_SECRET));
}

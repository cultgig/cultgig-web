/**
 * A 30 second, per-user, in-memory cache. Kept free of imports so that anything which writes can
 * invalidate it without creating a cycle.
 */

const TTL_MS = 30_000;
const MAX_ENTRIES = 1_000;
/** Snapshots are large, so expired entries are dropped as soon as there are this many. */
const SWEEP_AT = 200;

const entries = new Map<string, { value: unknown; expiresAt: number }>();
const generations = new Map<string, number>();

export function clearDashboardCache(): void {
  entries.clear();
  generations.clear();
}

export function invalidateDashboard(userId: string): void {
  const prefix = `${userId}:`;
  for (const key of entries.keys()) {
    if (key.startsWith(prefix) || key === userId) entries.delete(key);
  }
  generations.set(userId, (generations.get(userId) ?? 0) + 1);
}

export async function cachedDashboard<T>(
  userId: string,
  load: () => Promise<T>,
  now = Date.now(),
  scope = "artist",
  ttlMs = TTL_MS,
): Promise<T> {
  const key = `${userId}:${scope}`;
  const hit = entries.get(key);
  if (hit && hit.expiresAt > now) return hit.value as T;
  const generation = generations.get(userId) ?? 0;
  const value = await load();
  // A write that landed while loading means this answer may already be stale.
  if ((generations.get(userId) ?? 0) === generation) {
    if (entries.size >= SWEEP_AT) {
      for (const [key, entry] of entries) if (entry.expiresAt <= now) entries.delete(key);
    }
    if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value!);
    entries.set(key, { value, expiresAt: now + ttlMs });
  }
  return value;
}

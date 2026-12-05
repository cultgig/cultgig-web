/**
 * A 30 second, per-user, in-memory cache. Kept free of imports so that anything which writes can
 * invalidate it without creating a cycle.
 */

const TTL_MS = 30_000;
const MAX_ENTRIES = 1_000;

const entries = new Map<string, { value: unknown; expiresAt: number }>();
const generations = new Map<string, number>();

export function invalidateDashboard(userId: string): void {
  entries.delete(userId);
  generations.set(userId, (generations.get(userId) ?? 0) + 1);
}

export async function cachedDashboard<T>(userId: string, load: () => Promise<T>, now = Date.now()): Promise<T> {
  const hit = entries.get(userId);
  if (hit && hit.expiresAt > now) return hit.value as T;
  const generation = generations.get(userId) ?? 0;
  const value = await load();
  // A write that landed while loading means this answer may already be stale.
  if ((generations.get(userId) ?? 0) === generation) {
    if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value!);
    entries.set(userId, { value, expiresAt: now + TTL_MS });
  }
  return value;
}

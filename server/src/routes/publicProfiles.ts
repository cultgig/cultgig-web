import { Router } from "express";
import { DomainError } from "../lib/errors";
import { limitPerMinute } from "../middleware/rateLimit";
import { getPublicArtist } from "../modules/artistProfile/actions";

export const PUBLIC_PROFILE_TTL_SECONDS = 60;
const MAX_ENTRIES = 200;

type Result = Awaited<ReturnType<typeof getPublicArtist>>;
const cache = new Map<string, { value: Result; expiresAt: number }>();

export function resetPublicProfileCacheForTests(): void {
  cache.clear();
}

/**
 * The anonymous view of a published profile, as a plain GET so browsers can cache it for a minute
 * and then revalidate by ETag (Express adds it and answers 304). Signed-in visitors use the RPC
 * action, which can differ for the owner.
 */
export function createPublicProfilesRouter(): Router {
  const router = Router();
  router.get("/artists/:slug", limitPerMinute(60), async (request, response, next) => {
    try {
      const slug = String(request.params.slug);
      if (!/^[a-z0-9-]{1,80}$/.test(slug)) throw new DomainError("not_found", "This artist profile isn't available.");
      let entry = cache.get(slug);
      if (!entry || entry.expiresAt <= Date.now()) {
        const value = await getPublicArtist(null, { slug });
        entry = { value, expiresAt: Date.now() + PUBLIC_PROFILE_TTL_SECONDS * 1_000 };
        if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!);
        cache.set(slug, entry);
      }
      response.set("Cache-Control", `public, max-age=${PUBLIC_PROFILE_TTL_SECONDS}`);
      response.json({ ok: true, data: entry.value });
    } catch (error) {
      next(error);
    }
  });
  return router;
}

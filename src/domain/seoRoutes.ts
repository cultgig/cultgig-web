/**
 * The public pages a search engine should know about. Plain data with no imports, so
 * scripts/generate-sitemap.mjs can read it under Node as well as the app and the tests.
 * A test checks every path here against the router.
 */
export const STATIC_PUBLIC_PATHS = [
  "/",
  "/explore",
  "/categories",
  "/how-it-works",
  "/for-artists",
  "/for-businesses",
  "/pricing",
  "/faq",
  "/about",
  "/guides",
  "/safety",
  "/support",
  "/accessibility",
  "/terms",
  "/privacy",
  "/refund-policy",
  "/community-guidelines",
] as const;

/** Areas that hold private or per-user pages. robots.txt keeps crawlers out of them. */
export const PRIVATE_PATH_PREFIXES = [
  "/artist/",
  "/client/",
  "/admin",
  "/messages",
  "/bookings/",
  "/settings",
  "/notifications",
  "/checkout/",
  "/onboarding",
  "/sign-in",
  "/sign-up",
  "/auth/",
  "/system/",
] as const;

/** Guide slugs, kept in step with src/data/guides.ts by a test. */
export const GUIDE_SLUGS = [
  "writing-a-clear-event-brief",
  "building-an-artist-portfolio",
  "how-versioned-offers-protect-both-sides",
  "preparing-for-sangeet-and-wedding-bookings",
] as const;

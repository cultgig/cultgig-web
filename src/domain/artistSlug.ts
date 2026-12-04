export const ARTIST_SLUG_PATTERN = /^[a-z0-9-]{3,40}$/;

export const RESERVED_ARTIST_SLUGS = new Set([
  "admin", "api", "artist", "artists", "client", "login", "sign-in", "sign-up",
  "onboarding", "dashboard", "settings", "terms", "privacy", "about", "help",
  "support", "cultgig", "www", "auth", "bookings", "categories", "checkout",
  "explore", "gigs", "legal", "messages", "notifications", "root", "search",
  "signup", "system",
]);

export function isValidArtistSlug(slug: string): boolean {
  return ARTIST_SLUG_PATTERN.test(slug) && !RESERVED_ARTIST_SLUGS.has(slug);
}

export function slugifyArtistName(value: string): string {
  return value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

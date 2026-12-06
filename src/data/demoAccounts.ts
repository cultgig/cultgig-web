/* Kept apart from demoSeed so the production bundle does not carry the whole demo database. */

/** One-click demo sign-in accounts surfaced on the sign-in page. */
export const FEATURED_DEMO_ACCOUNTS = [
  { userId: "demo-client-zoe", label: "Zoe Fernandes", detail: "Client · Bandra Terrace Bistro, Mumbai" },
  { userId: "demo-artist-rhea", label: "Rhea Kapoor", detail: "Artist · Acoustic vocalist, Mumbai" },
  { userId: "demo-client-aarav", label: "Aarav Mehta", detail: "Client · Planning a family wedding, Jaipur" },
  { userId: "demo-artist-meera", label: "Meera Joshi", detail: "Artist · Event photographer, New Delhi" },
] as const;

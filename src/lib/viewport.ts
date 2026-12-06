/** Matches the `lg` breakpoint, where the side hero images appear. */
export const DESKTOP_MEDIA_QUERY = "(min-width: 1024px)";

export function isDesktopViewport(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

/**
 * Props for a hero image that is hidden below the `lg` breakpoint. A hidden image still downloads
 * when it is eager, so on small screens it stays lazy (never fetched while hidden) and only
 * desktop asks for it at high priority.
 */
export function heroImageLoading(): { loading: "eager" | "lazy"; fetchpriority?: "high" } {
  return isDesktopViewport() ? { loading: "eager", fetchpriority: "high" } : { loading: "lazy" };
}

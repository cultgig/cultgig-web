/**
 * Asks the browser to start fetching an image now. Safe to call more than once for the same
 * address: the second call does nothing. A head-level preload in the HTML would start earlier
 * still, but index.html is shared by every route and the image file name changes on each build.
 */
export function preloadImage(href: string, options: { media?: string; fetchPriority?: "high" | "low" } = {}): void {
  if (typeof document === "undefined" || !href) return;
  const existing = Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"][as="image"]'));
  if (existing.some((link) => link.getAttribute("href") === href)) return;
  const link = document.createElement("link");
  link.setAttribute("rel", "preload");
  link.setAttribute("as", "image");
  link.setAttribute("href", href);
  if (options.media) link.setAttribute("media", options.media);
  if (options.fetchPriority) link.setAttribute("fetchpriority", options.fetchPriority);
  document.head.append(link);
}

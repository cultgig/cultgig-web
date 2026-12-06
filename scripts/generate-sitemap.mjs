/**
 * Writes robots.txt and sitemap.xml into the build output (dist by default).
 *
 *   node scripts/generate-sitemap.mjs [--out dist]
 *
 * The sitemap lists the static public pages, every category page, the guides, the category and
 * city pages that actually have artists, and the top published artist profiles. The profiles come
 * from the API at build time (the public `searchArtists` action). If the API cannot be reached the
 * script says so and writes the static pages only: a build never fails because of the API.
 *
 * Reads VITE_SITE_URL and VITE_API_BASE_URL from the environment or .env. It never prints them.
 *
 * The page lists live in TypeScript files (src/domain). Node cannot run those everywhere, so they
 * are stripped of their types with Vite's own transformer, which `npm run build` already has.
 * They must stay plain data: type-only imports are fine, runtime imports are refused.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFile } from "node:fs/promises";
import { transformWithOxc } from "vite";

async function loadDataModule(relativePath) {
  const file = fileURLToPath(new URL(relativePath, import.meta.url));
  const { code } = await transformWithOxc(await readFile(file, "utf8"), file, { lang: "ts" });
  if (/^\s*import\s/m.test(code)) throw new Error(`${relativePath} must be plain data: it has a runtime import.`);
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
}

const { ONBOARDING_CATEGORIES } = await loadDataModule("../src/domain/onboardingQuestions.ts");
const { categoryCityPages, citySlug } = await loadDataModule("../src/domain/locations.ts");
const { GUIDE_SLUGS, PRIVATE_PATH_PREFIXES, STATIC_PUBLIC_PATHS } = await loadDataModule("../src/domain/seoRoutes.ts");

export const DEFAULT_SITE_URL = "https://www.cultgig.com";
/** Profiles listed in the sitemap, best first. A sitemap file may hold 50,000; this one stays modest. */
export const MAX_ARTIST_URLS = 200;
const PAGE_SIZE = 24;
const REQUEST_TIMEOUT_MS = 20_000;
const SLUG = /^[a-z0-9-]{1,80}$/;

export function normalizeSiteUrl(value) {
  const raw = (value || "").trim().replace(/\/+$/, "");
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : DEFAULT_SITE_URL;
  } catch {
    return DEFAULT_SITE_URL;
  }
}

export function buildRobotsTxt(siteUrl = DEFAULT_SITE_URL) {
  return [
    "User-agent: *",
    "Allow: /",
    ...PRIVATE_PATH_PREFIXES.map((prefix) => `Disallow: ${prefix}`),
    "",
    `Sitemap: ${normalizeSiteUrl(siteUrl)}/sitemap.xml`,
    "",
  ].join("\n");
}

const escapeXml = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export function buildSitemapXml(paths, siteUrl = DEFAULT_SITE_URL) {
  const base = normalizeSiteUrl(siteUrl);
  const unique = [...new Set(paths)];
  const urls = unique.map((path) => `  <url><loc>${escapeXml(path === "/" ? `${base}/` : `${base}${path}`)}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

/** The pages that need no API: static pages, all category pages and the guides. */
export function staticPaths() {
  return [
    ...STATIC_PUBLIC_PATHS,
    ...ONBOARDING_CATEGORIES.map((slug) => `/categories/${slug}`),
    ...GUIDE_SLUGS.map((slug) => `/guides/${slug}`),
  ];
}

async function rpc(apiBaseUrl, fetcher, action, input) {
  const response = await fetcher(`${apiBaseUrl}/api/rpc`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, input }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`The API answered ${response.status}.`);
  const body = await response.json();
  if (!body || body.ok === false || typeof body.data !== "object" || body.data === null) throw new Error("The API sent an unexpected response.");
  return body.data;
}

/** Slugs of the top published artists, best first. Throws if the first page cannot be read. */
export async function fetchArtistSlugs({ apiBaseUrl, fetcher = fetch, max = MAX_ARTIST_URLS }) {
  const slugs = [];
  let cursor;
  while (slugs.length < max) {
    let page;
    try {
      page = await rpc(apiBaseUrl, fetcher, "searchArtists", { sort: "best", limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) });
    } catch (error) {
      if (slugs.length === 0) throw error;
      break; // keep what the earlier pages gave us
    }
    for (const item of Array.isArray(page.items) ? page.items : []) {
      if (typeof item?.slug === "string" && SLUG.test(item.slug) && !slugs.includes(item.slug)) slugs.push(item.slug);
    }
    cursor = typeof page.nextCursor === "string" ? page.nextCursor : undefined;
    if (!cursor) break;
  }
  return slugs.slice(0, max);
}

/** The curated category and city pages that have at least one artist: an empty page is not listed. */
export async function fetchPopulatedCityPaths({ apiBaseUrl, fetcher = fetch }) {
  const paths = [];
  for (const page of categoryCityPages) {
    try {
      const result = await rpc(apiBaseUrl, fetcher, "searchArtists", { category: page.category, city: page.city, limit: 1 });
      if (Array.isArray(result.items) && result.items.length > 0) paths.push(`/categories/${page.category}/${citySlug(page.city)}`);
    } catch {
      // A page we could not check is left out rather than guessed at.
    }
  }
  return paths;
}

/**
 * Builds the list of paths. `source` says where the dynamic part came from, so the build log
 * can state it plainly: "api" or "static-only".
 */
export async function collectPaths({ apiBaseUrl, fetcher = fetch, log = () => {} }) {
  const base = staticPaths();
  if (!apiBaseUrl) {
    log("VITE_API_BASE_URL is not set: writing static pages only.");
    return { paths: base, source: "static-only", artists: 0, cityPages: 0 };
  }
  try {
    const artistSlugs = await fetchArtistSlugs({ apiBaseUrl, fetcher });
    const cityPaths = await fetchPopulatedCityPaths({ apiBaseUrl, fetcher });
    return {
      paths: [...base, ...cityPaths, ...artistSlugs.map((slug) => `/artists/${slug}`)],
      source: "api",
      artists: artistSlugs.length,
      cityPages: cityPaths.length,
    };
  } catch (error) {
    log(`The API could not be reached (${error instanceof Error ? error.message : "unknown error"}): writing static pages only.`);
    return { paths: base, source: "static-only", artists: 0, cityPages: 0 };
  }
}

export async function generateSitemap({ outDir, siteUrl, apiBaseUrl, fetcher = fetch, log = console.log }) {
  const site = normalizeSiteUrl(siteUrl);
  const result = await collectPaths({ apiBaseUrl: apiBaseUrl?.trim().replace(/\/+$/, ""), fetcher, log });
  await mkdir(outDir, { recursive: true });
  await writeFile(resolve(outDir, "sitemap.xml"), buildSitemapXml(result.paths, site));
  await writeFile(resolve(outDir, "robots.txt"), buildRobotsTxt(site));
  return { ...result, total: new Set(result.paths).size };
}

async function main() {
  try {
    process.loadEnvFile?.(resolve(fileURLToPath(new URL("..", import.meta.url)), ".env"));
  } catch {
    // No .env file: the variables may come from the host's environment.
  }
  const outIndex = process.argv.indexOf("--out");
  const outDir = resolve(outIndex > -1 && process.argv[outIndex + 1] ? process.argv[outIndex + 1] : "dist");
  const summary = await generateSitemap({
    outDir,
    siteUrl: process.env.VITE_SITE_URL,
    apiBaseUrl: process.env.VITE_API_BASE_URL,
    log: (message) => console.warn(`[sitemap] ${message}`),
  });
  console.log(`[sitemap] ${summary.total} URLs (${summary.source}: ${summary.artists} artist profiles, ${summary.cityPages} city pages) written to ${outDir}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error("[sitemap] failed to write the files:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

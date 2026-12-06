import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildRobotsTxt,
  buildSitemapXml,
  collectPaths,
  fetchArtistSlugs,
  generateSitemap,
  staticPaths,
} from "../scripts/generate-sitemap.mjs";

type Input = { cursor?: string; category?: string; city?: string; limit?: number };

/** A fake API: 30 artists in pages of 24, and artists only in Mumbai photography. */
function fakeApi(options: { fail?: boolean } = {}) {
  const calls: Input[] = [];
  const everyone = Array.from({ length: 30 }, (_, index) => ({ slug: `artist-${index + 1}` }));
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    if (options.fail) throw new TypeError("fetch failed");
    const { input } = JSON.parse(String(init?.body)) as { action: string; input: Input };
    calls.push(input);
    if (input.category) {
      const hit = input.category === "photography-and-videography" && input.city === "Mumbai";
      return Response.json({ ok: true, data: { items: hit ? [{ slug: "someone" }] : [], nextCursor: null } });
    }
    const start = input.cursor ? Number(input.cursor) : 0;
    const items = everyone.slice(start, start + 24);
    return Response.json({ ok: true, data: { items, nextCursor: start + 24 < everyone.length ? String(start + 24) : null } });
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);

describe("sitemap", () => {
  const dirs: string[] = [];
  afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });
  const tempDir = async () => { const dir = await mkdtemp(join(tmpdir(), "sitemap-")); dirs.push(dir); return dir; };

  it("lists the static pages, every category and the guides without needing the API", () => {
    const paths = staticPaths();
    expect(paths).toEqual(expect.arrayContaining(["/", "/explore", "/categories", "/faq", "/categories/music-and-bands", "/categories/other-creative-professionals", "/guides/writing-a-clear-event-brief"]));
    expect(paths.filter((path) => path.startsWith("/categories/"))).toHaveLength(15);
    expect(paths.some((path) => path.startsWith("/client") || path.startsWith("/artist/"))).toBe(false);
  });

  it("adds the top artist profiles and only the city pages that have artists", async () => {
    const { fetcher, calls } = fakeApi();
    const result = await collectPaths({ apiBaseUrl: "https://api.example.test", fetcher });
    expect(result.source).toBe("api");
    expect(result.paths).toContain("/artists/artist-1");
    expect(result.paths).toContain("/artists/artist-30");
    expect(result.paths).toContain("/categories/photography-and-videography/mumbai");
    expect(result.paths).not.toContain("/categories/music-and-bands/bengaluru");
    expect(result.cityPages).toBe(1);
    // Paged with the server's own cursor, never one huge request.
    expect(calls.filter((call) => !call.category).map((call) => call.cursor)).toEqual([undefined, "24"]);
  });

  it("stops at the artist cap and ignores slugs that are not safe URL paths", async () => {
    const fetcher = vi.fn(async () => Response.json({ ok: true, data: { items: [{ slug: "good-one" }, { slug: "Bad Slug/../x" }, { slug: "good-one" }, { slug: 5 }], nextCursor: "more" } })) as unknown as typeof fetch;
    expect(await fetchArtistSlugs({ apiBaseUrl: "https://api.example.test", fetcher, max: 1 })).toEqual(["good-one"]);
  });

  it("falls back to static pages when the API is down, and does not throw", async () => {
    const logs: string[] = [];
    const result = await collectPaths({ apiBaseUrl: "https://api.example.test", fetcher: fakeApi({ fail: true }).fetcher, log: (message) => logs.push(message) });
    expect(result.source).toBe("static-only");
    expect(result.paths).toEqual(staticPaths());
    expect(logs[0]).toMatch(/static pages only/);
  });

  it("falls back to static pages when no API is configured", async () => {
    const result = await collectPaths({ apiBaseUrl: "", fetcher: vi.fn() as unknown as typeof fetch, log: () => {} });
    expect(result.source).toBe("static-only");
  });

  it("writes valid sitemap.xml and robots.txt files", async () => {
    const outDir = await tempDir();
    const summary = await generateSitemap({ outDir, siteUrl: "https://example.test/", apiBaseUrl: "https://api.example.test", fetcher: fakeApi().fetcher, log: () => {} });
    const xml = await readFile(join(outDir, "sitemap.xml"), "utf8");
    const urls = locs(xml);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(urls).toHaveLength(summary.total);
    expect(urls).toContain("https://example.test/");
    expect(urls).toContain("https://example.test/artists/artist-2");
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls.every((url) => url.startsWith("https://example.test/") && !url.includes("//", 8))).toBe(true);
    const robots = await readFile(join(outDir, "robots.txt"), "utf8");
    expect(robots).toContain("Sitemap: https://example.test/sitemap.xml");
  });

  it("escapes characters that are special in XML", () => {
    expect(buildSitemapXml(["/a?x=1&y=2"], "https://example.test")).toContain("/a?x=1&amp;y=2");
  });
});

describe("robots.txt", () => {
  it("keeps crawlers out of private areas but not the public artist profiles", () => {
    const robots = buildRobotsTxt("https://www.cultgig.com");
    for (const area of ["/client/", "/artist/", "/messages", "/bookings/", "/checkout/", "/admin", "/sign-in"]) expect(robots).toContain(`Disallow: ${area}`);
    expect(robots).not.toMatch(/Disallow: \/artists/);
    expect(robots).toContain("Allow: /");
  });

  it("matches the file shipped in public/", async () => {
    expect(await readFile("public/robots.txt", "utf8")).toBe(buildRobotsTxt("https://www.cultgig.com"));
  });
});

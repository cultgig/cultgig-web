# SEO for the public pages

Last reviewed: 2026-12-06.

## The limitation, stated plainly

Cultgig is a client-rendered Vite app. The server sends one `index.html` for every address, and
the page for each route is built in the browser after JavaScript runs.

What a crawler sees **before** JavaScript runs, on every URL, is only what is in `index.html`:
the home-page title, description, canonical address (`/`), Open Graph tags, a `WebSite` JSON-LD
block and a "Loading…" shell. There is no category text, no artist name and no per-page
structured data in that HTML.

What that means in practice:

| Reader | Runs JavaScript? | What it gets |
| --- | --- | --- |
| Googlebot | Yes, in a second pass that can lag the first visit by hours or days | The per-route title, description, canonical, JSON-LD and page text from this work |
| Bing and other search engines | Partly and less reliably | Often only the shell. Treat per-route tags as best effort. |
| Link previews: WhatsApp, Facebook, LinkedIn, X, Slack, iMessage | **No** | Always the home-page title and `/og-image.jpg`, for every URL |
| Most AI and SEO crawlers, and any tool that fetches raw HTML | Usually not | The shell |

The practical consequence: the per-artist `og:image` (1200×630 Cloudinary crop) and the artist
title **do not appear in WhatsApp or Facebook previews today**. They are set in the DOM after
render, and those scrapers never see them. They help only for readers that run JavaScript. Do not
promise artists a personalised share card until one of the fixes below is in.

Everything below is worth doing and is correct for Google. It is not a substitute for the fixes.

## What is in place

- **Per-route metadata** (`src/hooks/usePageMeta.ts`): title, description, canonical URL, Open
  Graph and Twitter tags. The canonical is built from `VITE_SITE_URL` (default
  `https://www.cultgig.com`), drops query strings and fragments, and has no trailing slash. Pages
  that should not be indexed (unknown category, unknown artist, a city page with no artists) get
  `noindex,follow`. JSON-LD is removed when the route changes, so one page's data never lingers on
  the next.
- **Artist pages**: title is "Name, Category in City". `og:image` is one fixed Cloudinary
  transformation, `c_fill,g_auto,f_jpg,q_auto,w_1200,h_630`, the same for every artist, so it adds
  no variants per page. When the cover is not a Cloudinary ID (demo mode) the site-wide image is
  used.
- **Category pages** (`/categories`, `/categories/:slug`): rebuilt on `searchArtists` with the
  category applied. Each has an intro written in `src/content/categoryIntros.ts`, the top artists
  with "Show more artists" paging on the server's cursor, popular-city links, related categories
  and a Post a gig call to action.
- **City pages** (`/categories/:slug/:city`): exactly ten, from `categoryCityPages` in
  `src/domain/locations.ts`. Any other pair is a 404, so crawlers cannot discover thousands of thin
  pages. The ten are an editorial guess at big wedding and event cities for the trades that book
  most there, **not measured demand**. Replace them with Search Console data once there is some.
- **Home page**: the artist strip uses `searchArtists` with `limit: 4` and a 10-minute cache
  (`useFeaturedArtists`).
- **robots.txt and sitemap.xml**: `scripts/generate-sitemap.mjs`, run at the end of
  `npm run build`. `public/robots.txt` is a committed copy of the same output, checked by a test.

## Structured data

| Page | Type | Notes |
| --- | --- | --- |
| Home | `Organization` | Name, URL, description. `sameAs` lists only social profiles that are configured. `contactPoint` appears only if `VITE_SUPPORT_EMAIL` is set. **No `logo`**: the only raster is the 1200×630 share image, which is not a logo. Add one when there is a square mark of at least 112 px. |
| Artist profile | `Person`, or `LocalBusiness` with `AggregateRating` | See below. |
| `/categories`, category and city pages | `BreadcrumbList` | Home, Categories, category, city. |
| `/faq` | `FAQPage` | Built from the same list the page renders, word for word. |

**Why an artist with reviews is a `LocalBusiness` and not a `Person`.** In schema.org,
`aggregateRating` is not a property of `Person`. Putting it there is invalid markup. So a solo
artist with no reviews is a `Person`, and a profile with at least one review is a `LocalBusiness`
(address is city and state only, as no street address is held). A rating is emitted only when the
review count is a positive whole number and the average is between 1 and 5. With no reviews there is
no rating property at all. Individual reviews, reviewer text, contact details, prices, bio and user
IDs are never put in the markup. A test checks all of this.

**Not yet validated with Google's tools.** The markup was built to schema.org and Google's
documented required properties and is covered by unit tests, but the Rich Results Test and Schema
Markup Validator need a live URL and were not run. After deploying, test one URL of each kind:
home, a category, an artist with reviews, an artist without, and `/faq`. Note too that Google
shows review stars only for types and cases it supports, and may choose not to for a `LocalBusiness`
on a marketplace. The markup being valid does not promise a rich result.

## Sitemap

`node scripts/generate-sitemap.mjs [--out dist]` writes `sitemap.xml` and `robots.txt`.

- Always: the static pages (`src/domain/seoRoutes.ts`), all 15 category pages and the guides.
- From the API at build time (the public `searchArtists` action, best first, up to 200 profiles):
  `/artists/:slug`. Each of the ten city pages is listed only if a search finds at least one artist
  there.
- If `VITE_API_BASE_URL` is unset, or the API cannot be reached, the script says so and writes the
  static pages only. It exits 0, so a build never fails for this. It exits 1 only if it cannot
  write the files.
- No `lastmod`, `priority` or `changefreq`: we do not hold real modification dates, and Google
  ignores the other two.
- If the API is asleep (the host idles it), a build can fall back to static pages without anyone
  noticing. Read the `[sitemap]` line in the build log. It names the source and the counts.

The artist list is a snapshot from the moment of the build. New artists appear after the next
deploy. A scheduled rebuild would keep it fresh.

After the first deploy, submit `https://www.cultgig.com/sitemap.xml` in Google Search Console.

## Performance on public pages

- Images are lazy by default (`SafeImage`) and are fetched at fixed widths from a short list, with
  width and height set so nothing shifts.
- The home hero image is preloaded with `fetchpriority="high"` from the route, as the home chunk
  loads, only at the desktop breakpoint where it is shown. Below that breakpoint the image is
  lazy, because it is hidden and a hidden eager image still downloads. The same applies to the
  category page hero. A preload written into `index.html` would start earlier still, but that file
  is shared by every route and the image file name changes on each build, so it is not done.
- Nothing on the first screen waits on a data fetch. The hero, headline and search box are static;
  the artist strip renders a skeleton and fills in.

## Two real fixes, for later

Neither is attempted yet. Both would make per-page tags, text and structured data visible to every
reader, including link previews.

1. **Prerender the public routes at build time.** Render the static and category routes (and a
   capped list of artist pages from the API) to HTML files during `npm run build`, with the
   per-route head already filled in. Options are `vite-plugin-ssr` (now Vike) or a small script
   that drives a headless browser over the built site. This keeps the single-page app and the
   current host. The cost is a build step that needs the API and a rebuild to refresh artist pages.
2. **Move the public pages to a framework with server rendering** (Next.js, Remix, Astro) and keep
   the signed-in workspace as the existing app. This gives live, per-request HTML, so a new artist
   gets a proper page and preview at once. The cost is a second deployable and routing between them.

Prerendering is the smaller step and fixes the link-preview problem first. Do it before spending
more on structured data.

## After deploying

1. Open a category page and an artist page with "View source". Confirm you see only the shell.
   That is expected until one of the fixes above.
2. Use the URL Inspection tool in Search Console on one artist and one category, and compare the
   rendered HTML to what you expect.
3. Run the Rich Results Test on the five kinds of page named above.
4. Submit the sitemap.

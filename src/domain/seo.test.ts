import { describe, expect, it } from "vitest";
import { creativeCategories } from "@/data/categories";
import { categoryIntros } from "@/content/categoryIntros";
import { detailedFaqList } from "@/content/faq";
import { editorialGuides } from "@/data/guides";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { resolveRoute } from "@/app/routes";
import { categoryCityPages, categoryCityPath, cityFromSlug, citySlug, findCategoryCityPage, indianCities } from "./locations";
import { ogImageUrl } from "./mediaUrl";
import type { PublicArtistProfileDto } from "./publicProfile";
import { ONBOARDING_CATEGORIES } from "./onboardingQuestions";
import {
  absoluteUrl, artistJsonLd, artistMetaDescription, artistPageTitle, artistShareImage, breadcrumbJsonLd,
  canonicalPath, faqJsonLd, hasRealRating, organizationJsonLd,
} from "./seo";
import { GUIDE_SLUGS, STATIC_PUBLIC_PATHS } from "./seoRoutes";

const SITE = "https://www.cultgig.com";

function profile(extra: Partial<PublicArtistProfileDto> = {}): PublicArtistProfileDto {
  return {
    id: "a1", slug: "asha-rao", displayName: "Asha Rao", tagline: "Bridal mehendi with fine detail", bio: "Long private-ish bio text.",
    primaryCategory: "mehendi-artists", city: "Jaipur", state: "Rajasthan", coverPublicId: "artists/asha/cover", avatarPublicId: "artists/asha/avatar",
    ratingAvg: 0, ratingCount: 0, responseLabel: "Replies within a day", completedBookings: 0, languages: ["Hindi"],
    travel: { mode: "both", radiusKm: 50, cities: [] }, services: [], portfolio: { items: [], nextCursor: null }, reviews: { items: [], nextCursor: null }, availability: {},
    ...extra,
  };
}

describe("artist structured data", () => {
  it("never emits a rating when there are no reviews", () => {
    const data = artistJsonLd({ siteUrl: SITE, profile: profile({ ratingAvg: 0, ratingCount: 0 }) });
    expect(data["@type"]).toBe("Person");
    expect(JSON.stringify(data)).not.toMatch(/aggregateRating|ratingValue/);
  });

  it("does not trust a rating that cannot be real", () => {
    for (const bad of [{ ratingAvg: 4.8, ratingCount: 0 }, { ratingAvg: Number.NaN, ratingCount: 3 }, { ratingAvg: 0, ratingCount: 3 }, { ratingAvg: 7, ratingCount: 3 }, { ratingAvg: 4, ratingCount: 2.5 }, { ratingAvg: 4, ratingCount: -1 }]) {
      expect(hasRealRating(bad)).toBe(false);
      expect(JSON.stringify(artistJsonLd({ siteUrl: SITE, profile: profile(bad) }))).not.toContain("aggregateRating");
    }
  });

  it("emits the real aggregate rating, as a LocalBusiness, once there is a review", () => {
    const data = artistJsonLd({ siteUrl: SITE, profile: profile({ ratingAvg: 4.666, ratingCount: 3 }), image: "https://res.cloudinary.com/x/image/upload/a/b" });
    expect(data["@type"]).toBe("LocalBusiness");
    expect(data.aggregateRating).toEqual({ "@type": "AggregateRating", ratingValue: 4.7, ratingCount: 3, bestRating: 5, worstRating: 1 });
    expect(data.url).toBe(`${SITE}/artists/asha-rao`);
    expect(data.address).toMatchObject({ addressLocality: "Jaipur", addressRegion: "Rajasthan", addressCountry: "IN" });
  });

  it("leaves out the image and description it does not have", () => {
    const data = artistJsonLd({ siteUrl: SITE, profile: profile({ tagline: "  " }) });
    expect(data).not.toHaveProperty("image");
    expect(data).not.toHaveProperty("description");
  });

  it("carries no private or personal fields, and no individual reviews", () => {
    const data = JSON.stringify(artistJsonLd({
      siteUrl: SITE,
      profile: profile({ ratingAvg: 5, ratingCount: 1, reviews: { items: [{ id: "r", rating: 5, text: "Client wrote this", artistReply: "", createdAt: "2026-01-01" }], nextCursor: null } }),
    }));
    for (const forbidden of ["ownerUserId", "userId", "email", "phone", "contact", "Client wrote this", "bio", "Long private-ish", "availability", "responseLabel", "payout", "status"]) {
      expect(data).not.toContain(forbidden);
    }
  });

  it("titles the page with the name, category and city, and describes it in under 160 characters", () => {
    expect(artistPageTitle(profile())).toBe("Asha Rao, Mehendi artists in Jaipur");
    expect(artistMetaDescription(profile())).toMatch(/^Asha Rao is a mehendi artists artist in Jaipur\./);
    expect(artistMetaDescription(profile({ tagline: "x".repeat(400) })).length).toBeLessThanOrEqual(160);
    expect(artistMetaDescription(profile({ tagline: "" }))).toMatch(/request a quote/);
  });
});

describe("share image", () => {
  it("is always the one fixed 1200x630 Cloudinary transformation", () => {
    const url = ogImageUrl("artists/asha/cover", "democloud");
    expect(url).toBe("https://res.cloudinary.com/democloud/image/upload/c_fill,g_auto,f_jpg,q_auto,w_1200,h_630/artists/asha/cover");
    expect(artistShareImage("artists/asha/cover", "democloud")).toBe(url);
  });

  it("is left out when there is no usable cover or cloud name", () => {
    expect(artistShareImage("", "democloud")).toBeUndefined();
    expect(artistShareImage("https://example.test/photo.jpg", "democloud")).toBeUndefined();
    expect(artistShareImage("artists/asha/cover", "")).toBeUndefined();
    expect(() => ogImageUrl("../escape", "democloud")).toThrow();
  });
});

describe("other structured data", () => {
  it("builds Organization without empty profile links, and without a logo it does not have", () => {
    const data = organizationJsonLd({ siteUrl: SITE, name: "Cultgig", description: "d", sameAs: ["", "https://instagram.com/cultgig", undefined, "http://insecure.example"] });
    expect(data).toMatchObject({ "@type": "Organization", name: "Cultgig", url: `${SITE}/`, sameAs: ["https://instagram.com/cultgig"] });
    expect(data).not.toHaveProperty("logo");
    expect(data).not.toHaveProperty("contactPoint");
    expect(organizationJsonLd({ siteUrl: SITE, name: "Cultgig", description: "d", sameAs: [] })).not.toHaveProperty("sameAs");
    expect(organizationJsonLd({ siteUrl: SITE, name: "Cultgig", description: "d", sameAs: [], supportEmail: "help@example.test" })).toHaveProperty("contactPoint.email", "help@example.test");
  });

  it("builds BreadcrumbList with positions from 1 and absolute addresses", () => {
    const data = breadcrumbJsonLd(SITE, [{ name: "Home", path: "/" }, { name: "Categories", path: "/categories" }, { name: "Mehendi", path: "/categories/mehendi-artists" }]);
    expect(data["@type"]).toBe("BreadcrumbList");
    expect(data.itemListElement).toEqual([
      { "@type": "ListItem", position: 1, name: "Home", item: `${SITE}/` },
      { "@type": "ListItem", position: 2, name: "Categories", item: `${SITE}/categories` },
      { "@type": "ListItem", position: 3, name: "Mehendi", item: `${SITE}/categories/mehendi-artists` },
    ]);
  });

  it("builds FAQPage from exactly the questions the page shows", () => {
    const data = faqJsonLd(detailedFaqList)!;
    const entities = data.mainEntity as { name: string; acceptedAnswer: { text: string } }[];
    expect(entities.map((item) => item.name)).toEqual(detailedFaqList.map((item) => item.question));
    expect(entities.map((item) => item.acceptedAnswer.text)).toEqual(detailedFaqList.map((item) => item.answer));
    expect(faqJsonLd([])).toBeNull();
  });

  it("makes clean addresses", () => {
    expect(absoluteUrl("https://x.test/", "/a")).toBe("https://x.test/a");
    expect(absoluteUrl("https://x.test", "/")).toBe("https://x.test/");
    expect(canonicalPath("/a/b/?x=1#y")).toBe("/a/b");
    expect(canonicalPath("")).toBe("/");
  });
});

describe("category and city pages", () => {
  it("has an intro for every category, written out and not a placeholder", () => {
    for (const category of creativeCategories) {
      const intro = categoryIntros[category.slug];
      expect(intro.length, category.slug).toBeGreaterThan(250);
      expect(intro).not.toMatch(/lorem|ipsum|TODO/i);
    }
    expect(new Set(Object.values(categoryIntros)).size).toBe(creativeCategories.length);
  });

  it("has exactly ten city pages, each a real category and bundled city, with its own blurb", () => {
    expect(categoryCityPages).toHaveLength(10);
    const keys = categoryCityPages.map((page) => `${page.category}/${page.city}`);
    expect(new Set(keys).size).toBe(10);
    expect(new Set(categoryCityPages.map((page) => page.blurb)).size).toBe(10);
    for (const page of categoryCityPages) {
      expect(ONBOARDING_CATEGORIES).toContain(page.category);
      expect(indianCities).toContain(page.city);
    }
  });

  it("turns cities into URL segments and back, and only finds the listed pages", () => {
    expect(citySlug("New Delhi")).toBe("new-delhi");
    expect(cityFromSlug("new-delhi")).toBe("New Delhi");
    expect(cityFromSlug("atlantis")).toBeUndefined();
    expect(categoryCityPath("mehendi-artists", "New Delhi")).toBe("/categories/mehendi-artists/new-delhi");
    expect(findCategoryCityPage("mehendi-artists", "jaipur")?.city).toBe("Jaipur");
    expect(findCategoryCityPage("mehendi-artists", "mumbai")).toBeUndefined();
    expect(findCategoryCityPage("tattoo-artists", "jaipur")).toBeUndefined();
  });
});

describe("public route lists", () => {
  const notFound = resolveRoute("/this-page-does-not-exist").element;

  it("only lists static pages the router serves", () => {
    for (const path of STATIC_PUBLIC_PATHS) expect(resolveRoute(path).element, path).not.toBe(notFound);
  });

  it("keeps the guide slugs and category slugs in step with the app's own data", () => {
    expect([...GUIDE_SLUGS].sort()).toEqual(editorialGuides.map((guide) => guide.slug).sort());
    expect([...ONBOARDING_CATEGORIES].sort()).toEqual(creativeCategories.map((category) => category.slug).sort());
  });

  it("serves the city page route", () => {
    expect(resolveRoute("/categories/mehendi-artists/jaipur").element).not.toBe(notFound);
  });
});

describe("no private fields in a public payload", () => {
  const ALLOWED_CARD_KEYS = new Set(["id", "slug", "displayName", "city", "primaryCategory", "specialtyChips", "coverPublicId", "avatarPublicId", "fromPricePaise", "ratingAvg", "ratingCount", "responseLabel", "signals", "isAvailableOnRequestedDate"]);

  it("limits every searched artist card to the public card fields", async () => {
    const backend = createDemoBackend({ store: createMemoryStore() });
    const page = await backend.market.searchArtists({ sort: "best", limit: 24 });
    expect(page.items.length).toBeGreaterThan(0);
    for (const item of page.items) {
      expect(Object.keys(item).filter((key) => !ALLOWED_CARD_KEYS.has(key)), item.slug).toEqual([]);
    }
    expect(JSON.stringify(page)).not.toMatch(/ownerUserId|userId|email|phone|payout|strike|quickAnswers/);
  });
});

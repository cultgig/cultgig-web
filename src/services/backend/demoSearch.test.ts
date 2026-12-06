import { describe, expect, it } from "vitest";
import { createMemoryStore } from "../storage";
import { searchFiltersFromQuery, searchFiltersToQuery, toSearchInput } from "../../features/discovery/searchFilters";
import { createDemoBackend } from "./demoBackend";

const NOW = new Date("2026-11-23T10:00:00.000Z");
const backend = () => createDemoBackend({ store: createMemoryStore(), clock: () => NOW });

describe("demo-mode artist search", () => {
  it("returns only public cards, with no private fields", async () => {
    const page = await backend().market.searchArtists({ limit: 5 });
    expect(page.items.length).toBeGreaterThan(0);
    expect(page.totalIsApproximate).toBe(true);
    for (const card of page.items) {
      expect(Object.keys(card).sort()).toEqual([
        "avatarPublicId", "city", "coverPublicId", "displayName", "fromPricePaise", "id", "primaryCategory",
        "ratingAvg", "ratingCount", "responseLabel", "slug", "specialtyChips",
      ]);
    }
  });

  it("pages without repeating anyone, and filters by category", async () => {
    const market = backend().market;
    const first = await market.searchArtists({ limit: 2 });
    const seen = [...first.items];
    for (let cursor = first.nextCursor; cursor; ) {
      const next = await market.searchArtists({ limit: 2, cursor });
      seen.push(...next.items);
      cursor = next.nextCursor;
    }
    expect(new Set(seen.map((card) => card.id)).size).toBe(seen.length);
    const category = seen[0]!.primaryCategory;
    const only = await market.searchArtists({ category, limit: 24 });
    expect(only.items.every((card) => card.primaryCategory === category)).toBe(true);
  });

  it("offers facets", async () => {
    const facets = await backend().market.getSearchFacets();
    expect(facets.categories.length).toBeGreaterThan(0);
    expect(facets.cities.length).toBeLessThanOrEqual(20);
  });
});

describe("search filters in the address bar", () => {
  it("round-trips and ignores values the server would refuse", () => {
    const filters = searchFiltersFromQuery(new URLSearchParams("q=sufi&city=Delhi&price=15k_50k&rating=4.5&sort=price_low&date=2027-03-10&event=wedding"));
    expect(filters).toMatchObject({ q: "sufi", city: "Delhi", price: "15k_50k", minRating: 4.5, sort: "price_low", availableOn: "2027-03-10", eventType: "wedding" });
    expect(searchFiltersFromQuery(new URLSearchParams(searchFiltersToQuery(filters).slice(1)))).toEqual(filters);
    expect(toSearchInput(filters)).toMatchObject({ minPricePaise: 1_500_000, maxPricePaise: 5_000_000, minRating: 4.5, limit: 24 });
    const junk = searchFiltersFromQuery(new URLSearchParams("category=nope&rating=2&sort=drop&date=tomorrow&event=x&price=free"));
    expect(junk).toMatchObject({ category: "", minRating: 0, sort: "best", availableOn: "", eventType: "", price: "" });
  });
});

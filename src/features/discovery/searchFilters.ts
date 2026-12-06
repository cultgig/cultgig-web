import { ARTIST_SEARCH_SORTS, type ArtistSearchMinRating, type ArtistSearchSort, type SearchArtistsInput } from "@/domain/artistSearch";
import { creativeCategories } from "@/data/categories";
import type { CategorySlug } from "@/types/marketplace";

/** What the Explore screen's controls hold, and what its address bar remembers. */
export interface SearchFilters {
  q: string;
  category: CategorySlug | "";
  city: string;
  /** Rupees, as shown in the budget control. Sent to the server as paise. */
  maxPriceInr: number | null;
  availableOn: string;
  minRating: ArtistSearchMinRating;
  eventType: string;
  sort: ArtistSearchSort;
}

export const defaultSearchFilters: SearchFilters = {
  q: "", category: "", city: "", maxPriceInr: null, availableOn: "", minRating: 0, eventType: "", sort: "best",
};

export const EVENT_TYPE_OPTIONS = [
  { value: "wedding", label: "Wedding" },
  { value: "corporate", label: "Corporate" },
  { value: "birthday_party", label: "Birthday party" },
  { value: "concert_festival", label: "Concert or festival" },
  { value: "college_fest", label: "College fest" },
  { value: "private_party", label: "Private party" },
  { value: "brand_shoot", label: "Brand shoot" },
  { value: "cultural_religious", label: "Cultural or religious" },
] as const;

const RATINGS: readonly ArtistSearchMinRating[] = [0, 3, 4, 4.5];

export function searchFiltersFromQuery(query: URLSearchParams): SearchFilters {
  const price = Number(query.get("maxPrice"));
  const rating = Number(query.get("rating"));
  const sort = query.get("sort");
  const category = query.get("category");
  const date = query.get("date") ?? "";
  const eventType = query.get("event") ?? "";
  return {
    q: (query.get("q") ?? "").slice(0, 80),
    category: creativeCategories.some((item) => item.slug === category) ? (category as CategorySlug) : "",
    city: (query.get("city") ?? "").slice(0, 80),
    maxPriceInr: Number.isFinite(price) && price > 0 ? Math.floor(price) : null,
    availableOn: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "",
    minRating: RATINGS.find((value) => value === rating) ?? 0,
    eventType: EVENT_TYPE_OPTIONS.some((item) => item.value === eventType) ? eventType : "",
    sort: ARTIST_SEARCH_SORTS.find((value) => value === sort) ?? "best",
  };
}

export function searchFiltersToQuery(filters: SearchFilters): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.category) params.set("category", filters.category);
  if (filters.city) params.set("city", filters.city);
  if (filters.maxPriceInr) params.set("maxPrice", String(filters.maxPriceInr));
  if (filters.availableOn) params.set("date", filters.availableOn);
  if (filters.minRating) params.set("rating", String(filters.minRating));
  if (filters.eventType) params.set("event", filters.eventType);
  if (filters.sort !== "best") params.set("sort", filters.sort);
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function activeSearchFilterCount(filters: SearchFilters): number {
  return [filters.category, filters.city, filters.maxPriceInr, filters.availableOn, filters.minRating, filters.eventType].filter(Boolean).length;
}

export function toSearchInput(filters: SearchFilters, limit = 24): SearchArtistsInput {
  return {
    ...(filters.q.trim() ? { q: filters.q.trim() } : {}),
    ...(filters.category ? { category: filters.category } : {}),
    ...(filters.city ? { city: filters.city } : {}),
    ...(filters.maxPriceInr ? { maxPricePaise: filters.maxPriceInr * 100 } : {}),
    ...(filters.availableOn ? { availableOn: filters.availableOn } : {}),
    ...(filters.minRating ? { minRating: filters.minRating } : {}),
    ...(filters.eventType ? { eventType: filters.eventType } : {}),
    sort: filters.sort,
    limit,
  };
}

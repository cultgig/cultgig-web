import type { CategorySlug } from "../types/marketplace";
import type { ArtistSignal } from "./safety";

/** The shapes shared by the `searchArtists` / `getSearchFacets` actions and the screens that call them. */
export const ARTIST_SEARCH_SORTS = ["best", "rating", "price_low", "price_high", "newest"] as const;
export type ArtistSearchSort = (typeof ARTIST_SEARCH_SORTS)[number];

export const ARTIST_SEARCH_MIN_RATINGS = [0, 3, 4, 4.5] as const;
export type ArtistSearchMinRating = (typeof ARTIST_SEARCH_MIN_RATINGS)[number];

export const ARTIST_SEARCH_MAX_LIMIT = 24;
export const ARTIST_SEARCH_MAX_QUERY = 80;
/** The first page reports at most this many matches: counting further is not worth it. */
export const ARTIST_SEARCH_COUNT_CAP = 500;

export interface SearchArtistsInput {
  q?: string;
  category?: CategorySlug;
  categories?: CategorySlug[];
  city?: string;
  minPricePaise?: number;
  maxPricePaise?: number;
  minRating?: ArtistSearchMinRating;
  /** YYYY-MM-DD */
  availableOn?: string;
  /** An event-specialty key such as "wedding". */
  eventType?: string;
  sort?: ArtistSearchSort;
  cursor?: string;
  limit?: number;
}

/** The public card for one artist. Nothing private belongs here: no contact details, user id or status. */
export interface ArtistCardDto {
  id: string;
  slug: string;
  displayName: string;
  city: string;
  primaryCategory: CategorySlug;
  specialtyChips: string[];
  coverPublicId: string;
  avatarPublicId: string;
  /** Cheapest active service, or null when the artist quotes on request. */
  fromPricePaise: number | null;
  ratingAvg: number;
  ratingCount: number;
  responseLabel: string;
  /** Plain facts such as "No completed bookings yet". Information, not warnings. */
  signals?: ArtistSignal[];
  isAvailableOnRequestedDate?: boolean;
}

export interface SearchArtistsResult {
  items: ArtistCardDto[];
  nextCursor: string | null;
  totalIsApproximate: true;
  /** First page only, capped at ARTIST_SEARCH_COUNT_CAP. */
  approximateCount?: number;
}

export interface SearchFacets {
  categories: { slug: CategorySlug; count: number }[];
  cities: { city: string; count: number }[];
  priceRange: { minPaise: number; maxPaise: number; p25Paise?: number } | null;
  priceRangeScope?: { category?: CategorySlug; city?: string };
}

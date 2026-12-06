import type { CategorySlug } from "../types/marketplace";
import type { ArtistCardDto } from "./artistSearch";
import type { ArtistSignal } from "./safety";

/** How many portfolio items and reviews the profile ships with; the rest load on request. */
export const PROFILE_PORTFOLIO_PAGE = 9;
export const PROFILE_REVIEW_PAGE = 5;
/** Days of availability the profile shows. */
export const PROFILE_AVAILABILITY_DAYS = 60;
/** The most artists one client can keep saved. */
export const MAX_SAVED_ARTISTS = 100;
/** The most artists a client can ask for quotes, or compare, in one go. */
export const MAX_BULK_QUOTES = 5;
export const MAX_COMPARED_ARTISTS = 3;

export interface PublicService {
  id: string;
  title: string;
  fromPricePaise: number;
  unit: string;
  inclusions: string[];
}

export interface PublicPortfolioItem {
  id: string;
  kind: "image" | "video" | "audio" | "link";
  title: string;
  caption: string;
  /** Cloudinary id for images and video; empty for external links. */
  publicId: string;
  url: string;
  posterUrl: string;
  durationSec: number | null;
}

export interface PublicReview {
  id: string;
  rating: number;
  text: string;
  artistReply: string;
  createdAt: string;
}

export interface Page<T, C> {
  items: T[];
  nextCursor: C | null;
}
export type PortfolioCursor = { order: number; id: string };
export type ReviewCursor = { createdAt: string; id: string };

/** The one projection a client sees. Never carries contact, payout, quick answers, strikes or user ids. */
export interface PublicArtistProfileDto {
  id: string;
  slug: string;
  displayName: string;
  tagline: string;
  bio: string;
  primaryCategory: CategorySlug;
  city: string;
  state: string;
  coverPublicId: string;
  avatarPublicId: string;
  ratingAvg: number;
  ratingCount: number;
  responseLabel: string;
  completedBookings: number;
  signals?: ArtistSignal[];
  languages: string[];
  travel: { mode: string; radiusKm: number; cities: string[] };
  services: PublicService[];
  portfolio: Page<PublicPortfolioItem, PortfolioCursor>;
  reviews: Page<PublicReview, ReviewCursor>;
  /** Date (YYYY-MM-DD) to whether the artist can take it. Never says why. */
  availability: Record<string, boolean>;
}

export interface SavedArtistCard extends ArtistCardDto {
  savedAt: string;
}

export interface SavedArtistsPage {
  items: SavedArtistCard[];
  nextCursor: string | null;
  /** Saved artists left out because they are no longer published. */
  hiddenCount: number;
}

export interface ToggleSavedResult {
  saved: boolean;
}

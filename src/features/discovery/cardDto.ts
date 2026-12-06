import { artistRating } from "@/state/selectors";
import type { ArtistCardDto } from "@/domain/artistSearch";
import type { ArtistProfile, Review } from "@/types/marketplace";

function demoResponseLabel(median: number | null | undefined): string {
  if (typeof median !== "number") return "Response time not yet available";
  if (median <= 60) return "Replies within an hour";
  if (median <= 240) return "Replies within a few hours";
  return median <= 1_440 ? "Replies the same day" : "Replies within a day";
}

/**
 * A card for a profile the browser already holds: the viewer's saved artists, an artist someone
 * applied from, and the whole demo-mode directory. In demo mode the "public IDs" are image URLs,
 * and the card shows them as they are.
 */
export function artistToCard(artist: ArtistProfile, reviews: Review[] = []): ArtistCardDto {
  const rating = artistRating(reviews, artist.id);
  const featured = artist.portfolio.find((item) => item.featured && item.type === "image") ?? artist.portfolio.find((item) => item.type === "image");
  return {
    id: artist.id,
    slug: artist.slug,
    displayName: artist.displayName,
    city: artist.city,
    primaryCategory: artist.primaryCategory,
    specialtyChips: (artist.specialties ?? []).slice(0, 3),
    coverPublicId: featured?.mediaUrl ?? artist.coverUrl,
    avatarPublicId: artist.avatarUrl,
    fromPricePaise: artist.startingPriceInr === null ? null : artist.startingPriceInr * 100,
    ratingAvg: rating?.average ?? 0,
    ratingCount: rating?.count ?? 0,
    responseLabel: demoResponseLabel(artist.responseStats?.medianReplyMinutes),
  };
}

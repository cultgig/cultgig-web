import { isActiveBooking } from "../domain/bookings";
import { canPublish } from "../domain/canPublish";
import { LEGAL_VERSIONS } from "../domain/legalVersions";
import { scoreGigMatch } from "../domain/gigs";
import type {
  ArtistProfile,
  ConversationThread,
  EventGig,
  MarketplaceRole,
  Review,
  ReviewRatings,
  UserAccount,
} from "../types/marketplace";

/** Pure derivations over snapshot data. Keep components free of business calculations. */

export function unreadCount(thread: ConversationThread, viewerId: string): number {
  const storedCount = thread.unreadCountByUser?.[viewerId];
  if (typeof storedCount === "number") return storedCount;
  const lastRead = thread.lastReadAt[viewerId] ?? "";
  return thread.messages.filter((m) => m.senderUserId !== viewerId && m.createdAt > lastRead).length;
}

export function totalUnreadMessages(threads: ConversationThread[], viewerId: string): number {
  return threads.reduce((sum, t) => sum + unreadCount(t, viewerId), 0);
}

export function artistRating(reviews: Review[], artistProfileId: string): { average: number; count: number } | null {
  const mine = reviews.filter((r) => r.artistProfileId === artistProfileId && r.status !== "removed");
  if (!mine.length) return null;
  const average = mine.reduce((s, r) => s + r.ratings.overall, 0) / mine.length;
  return { average: Math.round(average * 10) / 10, count: mine.length };
}

export function averageRatings(reviews: Review[]): ReviewRatings | null {
  if (!reviews.length) return null;
  const keys: (keyof ReviewRatings)[] = ["overall", "professionalism", "communication", "quality", "punctuality"];
  return Object.fromEntries(keys.map((k) => [k, Math.round((reviews.reduce((s, r) => s + r.ratings[k], 0) / reviews.length) * 10) / 10])) as unknown as ReviewRatings;
}

export function isAvailableOn(artist: ArtistProfile, date: string): boolean {
  return !artist.unavailableDates.includes(date);
}

/** Which workspace a user should land in after signing in. */
export function workspaceHome(user: UserAccount): string {
  const role = user.activeRole;
  if (user.onboarding[role] !== "complete") return `/onboarding/${role}`;
  return role === "artist" ? "/artist/dashboard" : "/client/dashboard";
}

export function needsOnboarding(user: UserAccount, role: MarketplaceRole): boolean {
  return user.onboarding[role] !== "complete";
}

export function activeBookingCount(bookings: { status: Parameters<typeof isActiveBooking>[0] }[]): number {
  return bookings.filter((b) => isActiveBooking(b.status)).length;
}

export function profileCompletion(artist: ArtistProfile | null): { percent: number; missing: { item: string; screen: string }[] } {
  if (!artist) return { percent: 0, missing: [{ item: "Create your artist profile", screen: "/artist/profile/edit" }] };
  const gate = artist.publishGate ?? canPublish({
    displayName: artist.displayName,
    primaryCategory: artist.primaryCategory,
    city: artist.city,
    avatar: artist.avatarUrl ? { url: artist.avatarUrl } : null,
    tagline: artist.tagline,
    bio: artist.bio,
    activePortfolioItems: artist.portfolio.length,
    services: artist.packages.map((pkg) => ({
      isActive: true,
      basePricePaise: pkg.priceInr === null ? null : Math.round(pkg.priceInr * 100),
    })),
    consents: artist.published
      ? {
          termsAt: artist.createdAt,
          privacyAt: artist.createdAt,
          artistAgreementAt: artist.createdAt,
          adultConfirmedAt: artist.createdAt,
          termsVersion: LEGAL_VERSIONS.terms,
          privacyVersion: LEGAL_VERSIONS.privacy,
          artistAgreementVersion: LEGAL_VERSIONS.artistAgreement,
        }
      : {
          termsAt: null,
          privacyAt: null,
          artistAgreementAt: null,
          adultConfirmedAt: null,
          termsVersion: "",
          privacyVersion: "",
          artistAgreementVersion: "",
        },
    tattooHygieneConfirmedAt: artist.tattooHygieneConfirmedAt ?? null,
  });
  return {
    percent: Math.round(((gate.totalChecks - gate.missing.length) / gate.totalChecks) * 100),
    missing: gate.missing,
  };
}

export function gigMatchesArtist(gig: EventGig, artist: ArtistProfile | null): boolean {
  if (!artist) return false;
  return gig.category === artist.primaryCategory || artist.secondaryCategories.includes(gig.category);
}

export function gigMatchScore(gig: EventGig, artist: ArtistProfile | null): number {
  return scoreGigMatch({
    category: gig.category,
    city: gig.city,
    eventType: gig.eventType,
    budgetMinPaise: gig.budgetMinInr === null ? null : Math.round(gig.budgetMinInr * 100),
    budgetMaxPaise: gig.budgetMaxInr === null ? null : Math.round(gig.budgetMaxInr * 100),
  }, artist ? {
    primaryCategory: artist.primaryCategory,
    secondaryCategories: artist.secondaryCategories,
    city: artist.city,
    serviceCities: artist.travelCities,
    eventSpecialtyChips: artist.eventSpecialtyChips,
    typicalPriceBand: artist.typicalPriceBand,
  } : null).score;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

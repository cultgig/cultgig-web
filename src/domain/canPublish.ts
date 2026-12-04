export interface PublishConsent {
  termsAt: Date | string | null;
  privacyAt: Date | string | null;
  termsVersion: string;
  privacyVersion: string;
}

export interface PublishService {
  isActive: boolean;
  basePricePaise: number | null;
}

export interface PublishProfile {
  displayName: string;
  primaryCategory: string;
  city: string;
  avatar: { url: string } | null;
  tagline: string;
  bio: string;
  activePortfolioItems: number;
  services: readonly PublishService[];
  consents: PublishConsent;
  tattooHygieneConfirmedAt: Date | string | null;
}

export interface PublishMissingItem {
  item: string;
  screen: string;
}

export interface PublishGateResult {
  canPublish: boolean;
  missing: PublishMissingItem[];
}

function hasValue(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function hasTimestamp(value: Date | string | null): boolean {
  if (value instanceof Date) return !Number.isNaN(value.valueOf());
  return typeof value === "string" && value.trim().length > 0 && !Number.isNaN(Date.parse(value));
}

export function canPublish(profile: PublishProfile): PublishGateResult {
  const missing: PublishMissingItem[] = [];
  const addMissing = (item: string, screen: string) => missing.push({ item, screen });

  if (!hasValue(profile.displayName)) addMissing("Artist or team name", "/onboarding/artist?edit=1&step=2");
  if (!hasValue(profile.primaryCategory)) addMissing("Primary category", "/onboarding/artist?edit=1&step=2");
  if (!hasValue(profile.city)) addMissing("City", "/onboarding/artist?edit=1&step=2");
  if (!hasValue(profile.avatar?.url)) addMissing("Profile photo", "/onboarding/artist?edit=1&step=4");
  if (!hasValue(profile.tagline)) addMissing("Tagline", "/onboarding/artist?edit=1&step=5");
  if (profile.bio.trim().length < 80) addMissing("Bio of at least 80 characters", "/onboarding/artist?edit=1&step=5");
  if (profile.activePortfolioItems < 3) addMissing("At least 3 active portfolio items", "/artist/portfolio");
  if (!profile.services.some((service) => (
    service.isActive
    && typeof service.basePricePaise === "number"
    && Number.isInteger(service.basePricePaise)
    && service.basePricePaise >= 0
  ))) {
    addMissing("At least 1 active service with a price", "/onboarding/artist?edit=1&step=6");
  }
  if (
    !hasTimestamp(profile.consents.termsAt)
    || !hasTimestamp(profile.consents.privacyAt)
    || !hasValue(profile.consents.termsVersion)
    || !hasValue(profile.consents.privacyVersion)
  ) {
    addMissing("Terms and privacy acceptance", "/onboarding/artist?edit=1&step=8");
  }
  if (
    profile.primaryCategory === "tattoo-artists"
    && !hasTimestamp(profile.tattooHygieneConfirmedAt)
  ) {
    addMissing("Tattoo hygiene and age confirmations", "/onboarding/artist?edit=1&step=3");
  }

  return { canPublish: missing.length === 0, missing };
}

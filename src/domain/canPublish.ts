import { LEGAL_VERSIONS } from "./legalVersions";

export interface PublishConsent {
  termsAt: Date | string | null;
  privacyAt: Date | string | null;
  artistAgreementAt: Date | string | null;
  adultConfirmedAt: Date | string | null;
  termsVersion: string;
  privacyVersion: string;
  artistAgreementVersion: string;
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
  totalChecks: number;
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

  if (!hasValue(profile.displayName)) addMissing("Artist or team name", "/artist/profile/edit#identity");
  if (!hasValue(profile.primaryCategory)) addMissing("Primary category", "/artist/profile/edit#identity");
  if (!hasValue(profile.city)) addMissing("City", "/artist/profile/edit#location");
  if (!hasValue(profile.avatar?.url)) addMissing("Profile photo", "/artist/profile/edit#photo");
  if (!hasValue(profile.tagline)) addMissing("Tagline", "/artist/profile/edit#tagline");
  if (profile.bio.trim().length < 80) addMissing("Bio of at least 80 characters", "/artist/profile/edit#bio");
  if (profile.activePortfolioItems < 3) addMissing("At least 3 active portfolio items", "/artist/portfolio");
  if (!profile.services.some((service) => (
    service.isActive
    && typeof service.basePricePaise === "number"
    && Number.isInteger(service.basePricePaise)
    && service.basePricePaise > 0
  ))) {
    addMissing("At least 1 active service with a price", "/artist/services");
  }
  if (
    !hasTimestamp(profile.consents.termsAt)
    || !hasTimestamp(profile.consents.privacyAt)
    || !hasTimestamp(profile.consents.artistAgreementAt)
    || !hasTimestamp(profile.consents.adultConfirmedAt)
    || profile.consents.termsVersion !== LEGAL_VERSIONS.terms
    || profile.consents.privacyVersion !== LEGAL_VERSIONS.privacy
    || profile.consents.artistAgreementVersion !== LEGAL_VERSIONS.artistAgreement
  ) {
    addMissing("Terms and privacy acceptance", "/artist/profile/edit#terms");
  }
  if (
    profile.primaryCategory === "tattoo-artists"
    && !hasTimestamp(profile.tattooHygieneConfirmedAt)
  ) {
    addMissing("Tattoo hygiene and age confirmations", "/artist/profile/edit#hygiene");
  }

  return {
    canPublish: missing.length === 0,
    missing,
    totalChecks: profile.primaryCategory === "tattoo-artists" ? 10 : 9,
  };
}

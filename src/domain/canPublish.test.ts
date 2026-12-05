import { describe, expect, it } from "vitest";
import { canPublish, type PublishProfile } from "./canPublish";
import { LEGAL_VERSIONS } from "./legalVersions";

const publishableProfile = (): PublishProfile => ({
  displayName: "The Example Studio",
  primaryCategory: "photography-and-videography",
  city: "Mumbai",
  avatar: { url: "https://res.cloudinary.com/example/image/upload/avatar.jpg" },
  tagline: "Photography for meaningful celebrations",
  bio: "A".repeat(80),
  activePortfolioItems: 3,
  services: [{ isActive: true, basePricePaise: 25_000 }],
  consents: {
    termsAt: "2026-12-01T10:00:00.000Z",
    privacyAt: "2026-12-01T10:00:00.000Z",
    artistAgreementAt: "2026-12-01T10:00:00.000Z",
    adultConfirmedAt: "2026-12-01T10:00:00.000Z",
    termsVersion: LEGAL_VERSIONS.terms,
    privacyVersion: LEGAL_VERSIONS.privacy,
    artistAgreementVersion: LEGAL_VERSIONS.artistAgreement,
  },
  tattooHygieneConfirmedAt: null,
});

describe("canPublish", () => {
  it("allows a profile meeting every publishing requirement", () => {
    expect(canPublish(publishableProfile())).toEqual({ canPublish: true, missing: [], totalChecks: 9 });
  });

  it("returns the route that fixes each missing portfolio and priced-service requirement", () => {
    const profile = publishableProfile();
    profile.activePortfolioItems = 2;
    profile.services = [{ isActive: false, basePricePaise: 10_000 }];

    expect(canPublish(profile).missing).toContainEqual({
      item: "At least 3 active portfolio items",
      screen: "/artist/portfolio",
    });
    expect(canPublish(profile).missing).toContainEqual({
      item: "At least 1 active service with a price",
      screen: "/artist/services",
    });
  });

  it("requires a bio of at least 80 characters and recorded consent versions and timestamps", () => {
    const profile = publishableProfile();
    profile.bio = "A".repeat(79);
    profile.consents.privacyAt = null;
    profile.consents.termsVersion = "";

    const missing = canPublish(profile).missing;
    expect(missing).toContainEqual({ item: "Bio of at least 80 characters", screen: "/artist/profile/edit#bio" });
    expect(missing).toContainEqual({ item: "Terms and privacy acceptance", screen: "/artist/profile/edit#terms" });
  });

  it("requires a fresh artist agreement version and adult confirmation", () => {
    const profile = publishableProfile();
    profile.consents.artistAgreementVersion = "outdated";
    profile.consents.adultConfirmedAt = null;
    expect(canPublish(profile).missing).toContainEqual({
      item: "Terms and privacy acceptance",
      screen: "/artist/profile/edit#terms",
    });
  });

  it("requires tattoo hygiene confirmations only for tattoo profiles", () => {
    const profile = publishableProfile();
    profile.primaryCategory = "tattoo-artists";

    expect(canPublish(profile).missing).toContainEqual({
      item: "Tattoo hygiene and age confirmations",
      screen: "/artist/profile/edit#hygiene",
    });
    profile.tattooHygieneConfirmedAt = "2026-12-01T10:00:00.000Z";
    expect(canPublish(profile).canPublish).toBe(true);
  });

  it("reports every missing publish requirement with its edit destination", () => {
    const profile = publishableProfile();
    profile.displayName = "";
    profile.primaryCategory = "";
    profile.city = "";
    profile.avatar = null;
    profile.tagline = "";
    profile.bio = "short";
    profile.activePortfolioItems = 2;
    profile.services = [{ isActive: true, basePricePaise: 0 }];
    profile.consents.termsAt = null;

    expect(canPublish(profile).missing).toEqual([
      { item: "Artist or team name", screen: "/artist/profile/edit#identity" },
      { item: "Primary category", screen: "/artist/profile/edit#identity" },
      { item: "City", screen: "/artist/profile/edit#location" },
      { item: "Profile photo", screen: "/artist/profile/edit#photo" },
      { item: "Tagline", screen: "/artist/profile/edit#tagline" },
      { item: "Bio of at least 80 characters", screen: "/artist/profile/edit#bio" },
      { item: "At least 3 active portfolio items", screen: "/artist/portfolio" },
      { item: "At least 1 active service with a price", screen: "/artist/services" },
      { item: "Terms and privacy acceptance", screen: "/artist/profile/edit#terms" },
    ]);
  });
});

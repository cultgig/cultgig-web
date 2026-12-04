import { describe, expect, it } from "vitest";
import { canPublish, type PublishProfile } from "./canPublish";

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
    termsVersion: "2026-12",
    privacyVersion: "2026-12",
  },
  tattooHygieneConfirmedAt: null,
});

describe("canPublish", () => {
  it("allows a profile meeting every publishing requirement", () => {
    expect(canPublish(publishableProfile())).toEqual({ canPublish: true, missing: [] });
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
      screen: "/onboarding/artist?edit=1&step=6",
    });
  });

  it("requires a bio of at least 80 characters and recorded consent versions and timestamps", () => {
    const profile = publishableProfile();
    profile.bio = "A".repeat(79);
    profile.consents.privacyAt = null;
    profile.consents.termsVersion = "";

    const missing = canPublish(profile).missing;
    expect(missing).toContainEqual({ item: "Bio of at least 80 characters", screen: "/onboarding/artist?edit=1&step=5" });
    expect(missing).toContainEqual({ item: "Terms and privacy acceptance", screen: "/onboarding/artist?edit=1&step=8" });
  });

  it("requires tattoo hygiene confirmations only for tattoo profiles", () => {
    const profile = publishableProfile();
    profile.primaryCategory = "tattoo-artists";

    expect(canPublish(profile).missing).toContainEqual({
      item: "Tattoo hygiene and age confirmations",
      screen: "/onboarding/artist?edit=1&step=3",
    });
    profile.tattooHygieneConfirmedAt = "2026-12-01T10:00:00.000Z";
    expect(canPublish(profile).canPublish).toBe(true);
  });
});

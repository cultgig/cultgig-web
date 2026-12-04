import { describe, expect, it } from "vitest";
import { createDemoSeed } from "../data/demoSeed";
import { gigMatchScore } from "./selectors";

describe("gigMatchScore", () => {
  it("adds a small score when an artist's A3 event-specialty chip overlaps the gig event type", () => {
    const seed = createDemoSeed(new Date("2026-01-01T00:00:00.000Z"));
    const artist = {
      ...seed.artistProfiles[0],
      primaryCategory: seed.gigs[0].category,
      secondaryCategories: [],
      eventSpecialtyChips: ["Wedding"],
    };
    const gig = { ...seed.gigs[0], category: artist.primaryCategory, eventType: "Wedding sangeet" };
    const otherEvent = { ...gig, eventType: "Corporate event" };

    expect(gigMatchScore(gig, artist)).toBe(6);
    expect(gigMatchScore(otherEvent, artist)).toBe(5);
    expect(gigMatchScore(gig, null)).toBe(0);
  });
});

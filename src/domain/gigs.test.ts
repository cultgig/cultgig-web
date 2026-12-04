import { describe, expect, it } from "vitest";
import { scoreGigMatch } from "./gigs";

const artist = {
  primaryCategory: "music-and-bands",
  secondaryCategories: ["singers-and-vocalists"],
  city: "Mumbai",
  serviceCities: ["Pune"],
  quickAnswers: { travelPreference: "my_city_only", typicalPriceBand: "5k_to_15k", eventSpecialties: ["wedding"] },
};

const gig = {
  category: "music-and-bands",
  city: "Mumbai",
  eventType: "Wedding reception",
  budgetMinPaise: 700_000,
  budgetMaxPaise: 1_200_000,
};

describe("scoreGigMatch", () => {
  it.each([
    ["primary category", { ...gig, city: "Delhi", eventType: "Conference", budgetMinPaise: 20_000_000, budgetMaxPaise: 25_000_000 }, 3, ["Matches your category"]],
    ["secondary category", { ...gig, category: "singers-and-vocalists", city: "Delhi", eventType: "Conference", budgetMinPaise: 20_000_000, budgetMaxPaise: 25_000_000 }, 2, ["Matches your category"]],
    ["city and travel city", { ...gig, category: "other-creative-professionals", city: "Pune", eventType: "Conference", budgetMinPaise: 20_000_000, budgetMaxPaise: 25_000_000 }, 1, ["You can travel here"]],
    ["nearby city travel preference", { ...gig, category: "other-creative-professionals", city: "Delhi", eventType: "Conference", budgetMinPaise: 20_000_000, budgetMaxPaise: 25_000_000 }, 1, ["You can travel here"], { travelPreference: "nearby_cities" }],
    ["price band", { ...gig, category: "other-creative-professionals", city: "Delhi", eventType: "Conference" }, 1, ["Budget fits your usual range"]],
    ["specialty", { ...gig, category: "other-creative-professionals", city: "Delhi", budgetMinPaise: 20_000_000, budgetMaxPaise: 25_000_000 }, 1, ["Matches your event type"]],
    ["unbookable date", { ...gig, category: "other-creative-professionals", city: "Delhi", eventType: "Conference", budgetMinPaise: 20_000_000, budgetMaxPaise: 25_000_000 }, -3, ["Date conflicts with your calendar"]],
  ])("scores %s", (_label, targetGig, score, reasons, quickAnswers = artist.quickAnswers) => {
    const dateBookable = _label !== "unbookable date";
    expect(scoreGigMatch(targetGig, { ...artist, quickAnswers }, dateBookable)).toMatchObject({ score, reasons });
  });

  it("adds each applicable factor and returns a date conflict reason", () => {
    expect(scoreGigMatch(gig, artist, false)).toEqual({
      score: 4,
      reasons: [
        "Matches your category",
        "In your city",
        "Budget fits your usual range",
        "Matches your event type",
        "Date conflicts with your calendar",
      ],
      dateBookable: false,
    });
  });

  it("does not score private criteria without an artist profile", () => {
    expect(scoreGigMatch(gig, null)).toEqual({ score: 0, reasons: [], dateBookable: true });
  });
});

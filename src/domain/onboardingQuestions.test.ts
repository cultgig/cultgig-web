import { describe, expect, it } from "vitest";
import {
  getOnboardingQuestionPages,
  getPublicEventSpecialtyChips,
  getPublicSpecialtyChips,
  isOnboardingQuestionAnswered,
  isOutsideTypicalPriceBand,
  ONBOARDING_CATEGORY_FOLLOW_UPS,
  ONBOARDING_CATEGORIES,
  ONBOARDING_CORE_QUESTIONS,
  ONBOARDING_CORE_QUESTIONS_PER_PAGE,
} from "./onboardingQuestions";

describe("onboarding question config", () => {
  it("defines valid answers for every core and category follow-up question", () => {
    const categories = Object.keys(ONBOARDING_CATEGORY_FOLLOW_UPS);
    expect(categories.sort()).toEqual([...ONBOARDING_CATEGORIES].sort());

    const definitions = [
      ...ONBOARDING_CORE_QUESTIONS,
      ...Object.values(ONBOARDING_CATEGORY_FOLLOW_UPS).flat(),
    ];
    for (const question of definitions) {
      if (question.kind === "single") {
        for (const option of question.options) {
          expect(isOnboardingQuestionAnswered(question, option), `${question.key}: ${option}`).toBe(true);
        }
        expect(isOnboardingQuestionAnswered(question, "not-an-option"), question.key).toBe(false);
      } else if (question.kind === "multi") {
        for (const option of question.options) {
          expect(isOnboardingQuestionAnswered(question, [option]), `${question.key}: ${option}`).toBe(true);
        }
        expect(isOnboardingQuestionAnswered(question, ["not-an-option"]), question.key).toBe(false);
      } else {
        expect(isOnboardingQuestionAnswered(question, "A creative professional describing original work"), question.key).toBe(true);
        expect(isOnboardingQuestionAnswered(question, "<script>unsafe</script>"), question.key).toBe(false);
      }
      expect(question.blocking).toBe(true);
    }
  });

  it("limits the core question screens to four questions and event specialties to three", () => {
    expect(ONBOARDING_CORE_QUESTIONS_PER_PAGE).toBe(4);
    for (const category of ONBOARDING_CATEGORIES) {
      const pages = getOnboardingQuestionPages(category);
      expect(pages[0]).toHaveLength(4);
      expect(pages[1]).toHaveLength(4);
      expect(pages[2].length).toBeLessThanOrEqual(3);
    }

    const eventSpecialties = ONBOARDING_CORE_QUESTIONS.find((question) => question.key === "eventSpecialties");
    expect(eventSpecialties).toBeDefined();
    expect(isOnboardingQuestionAnswered(eventSpecialties!, ["wedding", "corporate", "birthday_party"])).toBe(true);
    expect(isOnboardingQuestionAnswered(eventSpecialties!, ["wedding", "corporate", "birthday_party", "private_party"])).toBe(false);
  });

  it("exposes only validated display chips and checks per-event prices against band boundaries", () => {
    expect(getPublicSpecialtyChips({
      eventSpecialties: ["wedding", "not-an-option"],
      styles: ["candid"],
      other: "private onboarding text",
    }, "photography-and-videography")).toEqual(["Wedding", "Candid"]);
    expect(getPublicEventSpecialtyChips({ eventSpecialties: ["wedding", "private_party", "invalid"] }))
      .toEqual(["Wedding", "Private party"]);

    expect(isOutsideTypicalPriceBand(499_999, "under_5k")).toBe(false);
    expect(isOutsideTypicalPriceBand(500_000, "under_5k")).toBe(true);
    expect(isOutsideTypicalPriceBand(500_000, "5k_to_15k")).toBe(false);
    expect(isOutsideTypicalPriceBand(1_500_000, "5k_to_15k")).toBe(true);
    expect(isOutsideTypicalPriceBand(1_500_000, "15k_to_50k")).toBe(false);
    expect(isOutsideTypicalPriceBand(5_000_000, "above_50k")).toBe(false);
    expect(isOutsideTypicalPriceBand(499_999, "above_50k")).toBe(true);
  });
});

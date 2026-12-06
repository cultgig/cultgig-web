import { ONBOARDING_CATEGORIES } from "./onboardingQuestions";
import { indianCities, indianCityStates, indianStates } from "./locations";

/**
 * Client onboarding: the five server-owned steps and the C1-C8 quick questions.
 * Shared by the server (strict validation) and the page (rendering), so the two
 * cannot drift. C1 (client type) is captured in step 2; C2-C8 are step 3.
 */

export const CLIENT_ONBOARDING_STEPS = ["role", "about", "quick", "looking", "terms"] as const;
export type ClientOnboardingStepKey = (typeof CLIENT_ONBOARDING_STEPS)[number];
export const CLIENT_ONBOARDING_STEP_LABELS = ["Hiring", "About you", "Quick questions", "What you need", "Terms"] as const;

export const CLIENT_TYPES = ["individual", "company", "agency", "institution"] as const;
export type ClientType = (typeof CLIENT_TYPES)[number];
export const CLIENT_TYPES_WITH_ORGANISATION: readonly ClientType[] = ["company", "agency", "institution"];

export const CLIENT_EVENT_TYPES = [
  "Wedding", "Sangeet", "Mehendi", "Engagement", "Birthday", "Corporate event", "Product launch",
  "Restaurant or café evening", "Hotel or venue programming", "Festival", "Private party",
  "Photo or video shoot", "Interior commission", "Other",
] as const;

export const CLIENT_BUDGET_BANDS = ["under_5k", "5k_to_15k", "15k_to_50k", "above_50k", "not_sure"] as const;

export type ClientQuestionKey = "c1" | "c2" | "c3" | "c4" | "c5" | "c6" | "c7" | "c8";
export interface ClientQuestion {
  key: ClientQuestionKey;
  prompt: string;
  kind: "single" | "multi";
  options: readonly string[];
  maxSelections?: number;
  labels: Record<string, string>;
}

const pretty = (value: string) => value.replace(/[_-]/g, " ").replace(/^./, (c) => c.toUpperCase());
const labelsFor = (options: readonly string[], overrides: Record<string, string> = {}) =>
  Object.fromEntries(options.map((option) => [option, overrides[option] ?? pretty(option)]));

export const CLIENT_QUESTIONS: Record<ClientQuestionKey, ClientQuestion> = {
  c1: {
    key: "c1", prompt: "Who are you hiring for?", kind: "single", options: CLIENT_TYPES,
    labels: { individual: "Myself or my family", company: "A company", agency: "An agency or event planner", institution: "A school, college or institution" },
  },
  c2: {
    key: "c2", prompt: "What kind of artists are you looking for? Choose up to 3.", kind: "multi", maxSelections: 3,
    options: ONBOARDING_CATEGORIES, labels: labelsFor(ONBOARDING_CATEGORIES, { "djs-and-instrumentalists": "DJs and instrumentalists" }),
  },
  c3: { key: "c3", prompt: "What are you usually planning? Choose up to 3.", kind: "multi", maxSelections: 3, options: CLIENT_EVENT_TYPES, labels: labelsFor(CLIENT_EVENT_TYPES, Object.fromEntries(CLIENT_EVENT_TYPES.map((t) => [t, t]))) },
  c4: {
    key: "c4", prompt: "What is a typical budget per artist?", kind: "single", options: CLIENT_BUDGET_BANDS,
    labels: { under_5k: "Under ₹5,000", "5k_to_15k": "₹5,000 to ₹15,000", "15k_to_50k": "₹15,000 to ₹50,000", above_50k: "Above ₹50,000", not_sure: "Not sure yet" },
  },
  c5: {
    key: "c5", prompt: "How often do you hire artists?", kind: "single",
    options: ["first_time", "few_a_year", "monthly", "weekly"],
    labels: { first_time: "This is my first time", few_a_year: "A few times a year", monthly: "About once a month", weekly: "Every week" },
  },
  c6: {
    key: "c6", prompt: "How many guests do your events usually have?", kind: "single",
    options: ["under_50", "50_to_150", "150_to_500", "above_500"],
    labels: { under_50: "Under 50", "50_to_150": "50 to 150", "150_to_500": "150 to 500", above_500: "More than 500" },
  },
  c7: {
    key: "c7", prompt: "How did you hear about Cultgig?", kind: "single",
    options: ["search", "friend", "social", "artist", "other"],
    labels: { search: "Web search", friend: "A friend or colleague", social: "Social media", artist: "An artist invited me", other: "Somewhere else" },
  },
  c8: {
    key: "c8", prompt: "What matters most when you hire? Choose up to 2.", kind: "multi", maxSelections: 2,
    options: ["price", "reviews", "portfolio", "availability", "quick_replies", "local"],
    labels: { price: "Price", reviews: "Reviews", portfolio: "Portfolio quality", availability: "Availability on my date", quick_replies: "Quick replies", local: "Based in my city" },
  },
};

/** Questions asked on step 3 (C1 is the client type on step 2). */
export const CLIENT_QUICK_QUESTION_KEYS = ["c2", "c3", "c4", "c5", "c6", "c7", "c8"] as const satisfies readonly ClientQuestionKey[];
export type ClientQuickQuestionKey = (typeof CLIENT_QUICK_QUESTION_KEYS)[number];
export type ClientQuickAnswers = Partial<Record<ClientQuickQuestionKey, string | string[]>>;

export const CITY_OTHER = "Other";
export const CLIENT_CITY_CHOICES = [...indianCities, CITY_OTHER] as const;
export const OTHER_CITY_MIN = 2;
export const OTHER_CITY_MAX = 40;

/** Plain text only: letters (any script), spaces, dots, hyphens and apostrophes. */
export function validOtherCity(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const text = value.trim();
  return text.length >= OTHER_CITY_MIN && text.length <= OTHER_CITY_MAX && /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u.test(text);
}

export function stateForCity(city: string): string | null {
  return (indianCityStates as Record<string, string>)[city] ?? null;
}
export const CLIENT_STATES = indianStates;

export function clientOptionLabel(key: ClientQuestionKey, value: string): string {
  return CLIENT_QUESTIONS[key].labels[value] ?? value;
}

/** Validates a quick-answers object; returns an error message or null. Unknown keys and options are rejected. */
export function quickAnswersError(answers: unknown): string | null {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return "Answers must be an object.";
  for (const [key, value] of Object.entries(answers)) {
    if (!(CLIENT_QUICK_QUESTION_KEYS as readonly string[]).includes(key)) return "That question does not exist.";
    const question = CLIENT_QUESTIONS[key as ClientQuickQuestionKey];
    if (question.kind === "single") {
      if (typeof value !== "string" || !question.options.includes(value)) return "Choose one of the listed options.";
    } else {
      if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !question.options.includes(item))) return "Choose from the listed options.";
      if (new Set(value).size !== value.length) return "Remove the repeated choice.";
      if (value.length > (question.maxSelections ?? question.options.length)) return `Choose at most ${question.maxSelections}.`;
    }
  }
  return null;
}

import type { CategorySlug } from "../types/marketplace";

export const ONBOARDING_CATEGORIES = [
  "music-and-bands",
  "singers-and-vocalists",
  "djs-and-instrumentalists",
  "dance-and-choreography",
  "photography-and-videography",
  "mehendi-artists",
  "makeup-and-beauty",
  "saree-draping-and-styling",
  "painters-and-illustrators",
  "wall-art-and-murals",
  "models-and-fashion-talent",
  "tattoo-artists",
  "decorators-and-florists",
  "emcees-and-event-hosts",
  "other-creative-professionals",
] as const satisfies readonly CategorySlug[];

export type OnboardingCategory = (typeof ONBOARDING_CATEGORIES)[number];
export type OnboardingQuestionGroup =
  | "music_dj"
  | "photo_video"
  | "makeup_mehendi_saree"
  | "dance"
  | "tattoo_and_painters"
  | "decor_host_model_other";

export const ONBOARDING_CATEGORY_GROUPS = {
  "music-and-bands": "music_dj",
  "singers-and-vocalists": "music_dj",
  "djs-and-instrumentalists": "music_dj",
  "dance-and-choreography": "dance",
  "photography-and-videography": "photo_video",
  "mehendi-artists": "makeup_mehendi_saree",
  "makeup-and-beauty": "makeup_mehendi_saree",
  "saree-draping-and-styling": "makeup_mehendi_saree",
  "painters-and-illustrators": "tattoo_and_painters",
  "wall-art-and-murals": "tattoo_and_painters",
  "models-and-fashion-talent": "decor_host_model_other",
  "tattoo-artists": "tattoo_and_painters",
  "decorators-and-florists": "decor_host_model_other",
  "emcees-and-event-hosts": "decor_host_model_other",
  "other-creative-professionals": "decor_host_model_other",
} as const satisfies Record<OnboardingCategory, OnboardingQuestionGroup>;

export const ONBOARDING_QUESTION_OPTIONS = {
  workStyle: ["solo", "small_team", "agency_or_company"],
  monthlyBookings: ["just_starting", "1_to_3", "4_to_8", "9_or_more"],
  eventSpecialties: [
    "wedding",
    "corporate",
    "birthday_party",
    "concert_festival",
    "college_fest",
    "private_party",
    "brand_shoot",
    "cultural_religious",
  ],
  typicalPriceBand: ["under_5k", "5k_to_15k", "15k_to_50k", "above_50k"],
  bookingStyle: ["fixed_packages", "custom_quotes", "both"],
  travelPreference: ["my_city_only", "nearby_cities", "anywhere_in_india"],
  replySpeed: ["within_1_hour", "same_day", "next_day"],
  goal: ["more_bookings", "steady_income", "premium_clients", "build_portfolio"],
  musicGenres: ["bollywood", "edm", "house_techno", "hip_hop", "sufi_ghazal", "folk", "classical", "retro"],
  equipment: ["full_setup", "console_only", "no_equipment"],
  setLength: ["up_to_1h", "2_to_3h", "4h_plus"],
  photoStyles: ["candid", "traditional", "cinematic", "drone", "pre_wedding", "product_brand"],
  deliverables: ["edited_only", "raw_and_edited", "album_included"],
  deliveryTime: ["within_7_days", "8_to_21_days", "over_21_days"],
  beautyServices: ["bridal_makeup", "party_makeup", "hair_styling", "mehendi", "saree_draping"],
  workLocation: ["travel_to_venue", "studio_only", "both"],
  trial: ["free_trial", "paid_trial", "no_trial"],
  danceStyles: ["bollywood", "classical", "contemporary", "hip_hop", "folk", "bhangra"],
  danceFormat: ["solo", "group", "sangeet_choreography"],
  maxGroupSize: ["1_to_3", "4_to_10", "over_10"],
  tattooKind: ["tattoo"],
  muralKind: ["mural_painter"],
  portraitKind: ["portrait_or_live_painter"],
  decoratorKind: ["decorator"],
  hostAnchorKind: ["host_anchor"],
  modelKind: ["model"],
  otherKind: ["other"],
  decoratorStyles: ["floral", "themed", "minimal", "traditional", "lighting_led"],
  setupTime: ["up_to_2h", "2_to_4h", "4_to_8h", "over_8h_or_day_before"],
  hostFormats: ["wedding_sangeet", "corporate", "concerts"],
  modelShootTypes: ["fashion", "commercial", "ramp", "catalogue"],
  languages: [
    "English",
    "Hindi",
    "Bengali",
    "Marathi",
    "Tamil",
    "Telugu",
    "Kannada",
    "Malayalam",
    "Gujarati",
    "Punjabi",
    "Urdu",
    "Odia",
    "Assamese",
  ],
} as const;

export const ONBOARDING_QUESTION_LABELS: Readonly<Record<string, string>> = {
  workStyle: "How do you usually work?",
  monthlyBookings: "How many bookings do you usually take each month?",
  eventSpecialties: "Which events do you specialize in? Choose up to 3.",
  typicalPriceBand: "What is your typical price band per booking?",
  bookingStyle: "How do you prefer to price your work?",
  travelPreference: "How far are you willing to travel?",
  replySpeed: "How quickly do you usually reply?",
  goal: "What is your main goal on Cultgig?",
  genres: "Genres you work in",
  equipment: "Equipment",
  setLength: "Typical set length",
  styles: "Styles",
  deliverables: "Deliverables",
  deliveryTime: "Typical delivery time",
  services: "Services you offer",
  workLocation: "Where you work",
  trial: "Trial policy",
  format: "Format",
  maxGroupSize: "Largest group size",
  kind: "Type of creative work",
  setupTime: "Typical setup time",
  languages: "Languages",
  shootTypes: "Shoot types",
  other: "Describe your work",
  sterileSingleUseNeedlesAndGloves: "I use sterile, single-use needles and gloves",
  sanitizedEquipmentAndWorkspace: "I follow proper sanitisation for equipment and workspace",
  clients18OrAbove: "I only tattoo clients aged 18 or above",
};

export const TATTOO_CONFIRMATION_KEYS = [
  "sterileSingleUseNeedlesAndGloves",
  "sanitizedEquipmentAndWorkspace",
  "clients18OrAbove",
] as const;

export const ONBOARDING_OPTION_LABELS: Readonly<Record<string, string>> = {
  up_to_2h: "Up to 2 hours",
  "2_to_4h": "2 to 4 hours",
  "4_to_8h": "4 to 8 hours",
  over_8h_or_day_before: "More than 8 hours, or the day before",
  birthday_party: "Birthday party",
  concert_festival: "Concert or festival",
  college_fest: "College fest",
  private_party: "Private party",
  brand_shoot: "Brand shoot",
  cultural_religious: "Cultural or religious event",
  above_50k: "Above ₹50,000",
  under_5k: "Under ₹5,000",
  "5k_to_15k": "₹5,000–₹15,000",
  "15k_to_50k": "₹15,000–₹50,000",
  house_techno: "House / techno",
  hip_hop: "Hip-hop",
  sufi_ghazal: "Sufi / ghazal",
  pre_wedding: "Pre-wedding",
  product_brand: "Product / brand",
  bridal_makeup: "Bridal makeup",
  party_makeup: "Party makeup",
  hair_styling: "Hair styling",
  saree_draping: "Saree draping",
  travel_to_venue: "Travel to venue",
  studio_only: "Studio only",
  sangeet_choreography: "Sangeet choreography",
  maxGroupSize: "Largest group size",
  portrait_or_live_painter: "Portrait or live painter",
  lighting_led: "Lighting / LED",
  wedding_sangeet: "Wedding / sangeet",
  over_10: "Over 10",
  "1_to_3": "1–3",
  "4_to_10": "4–10",
  "9_or_more": "9 or more",
  "2_to_3h": "2–3 hours",
  "4h_plus": "4+ hours",
  within_1_hour: "Within 1 hour",
  same_day: "Same day",
  next_day: "Next day",
};

export function onboardingQuestionGroup(category: OnboardingCategory): OnboardingQuestionGroup {
  return ONBOARDING_CATEGORY_GROUPS[category];
}

export type OnboardingQuestionDefinition =
  | {
    key: string;
    label: string;
    kind: "single";
    options: readonly string[];
    publicChip?: boolean;
    blocking: true;
  }
  | {
    key: string;
    label: string;
    kind: "multi";
    options: readonly string[];
    maxSelections?: number;
    publicChip?: boolean;
    blocking: true;
  }
  | {
    key: string;
    label: string;
    kind: "text";
    minLength: number;
    maxLength: number;
    plainText: boolean;
    blocking: true;
  };

const single = (key: string, values: readonly string[], publicChip = false): OnboardingQuestionDefinition => ({
  key,
  label: ONBOARDING_QUESTION_LABELS[key] ?? key,
  kind: "single",
  options: values,
  ...(publicChip ? { publicChip: true } : {}),
  blocking: true,
});

const multi = (key: string, values: readonly string[], maxSelections?: number, publicChip = false): OnboardingQuestionDefinition => ({
  key,
  label: ONBOARDING_QUESTION_LABELS[key] ?? key,
  kind: "multi",
  options: values,
  ...(maxSelections === undefined ? {} : { maxSelections }),
  ...(publicChip ? { publicChip: true } : {}),
  blocking: true,
});

const textQuestion = (key: string, minLength: number, maxLength: number): OnboardingQuestionDefinition => ({
  key,
  label: ONBOARDING_QUESTION_LABELS[key] ?? key,
  kind: "text",
  minLength,
  maxLength,
  plainText: true,
  blocking: true,
});

export const ONBOARDING_CORE_QUESTIONS: readonly OnboardingQuestionDefinition[] = [
  single("workStyle", ONBOARDING_QUESTION_OPTIONS.workStyle),
  single("monthlyBookings", ONBOARDING_QUESTION_OPTIONS.monthlyBookings),
  multi("eventSpecialties", ONBOARDING_QUESTION_OPTIONS.eventSpecialties, 3, true),
  single("typicalPriceBand", ONBOARDING_QUESTION_OPTIONS.typicalPriceBand),
  single("bookingStyle", ONBOARDING_QUESTION_OPTIONS.bookingStyle),
  single("travelPreference", ONBOARDING_QUESTION_OPTIONS.travelPreference),
  single("replySpeed", ONBOARDING_QUESTION_OPTIONS.replySpeed),
  single("goal", ONBOARDING_QUESTION_OPTIONS.goal),
];

export const ONBOARDING_COMMON_QUESTION_KEYS = ONBOARDING_CORE_QUESTIONS.map((question) => question.key);

const musicQuestions: readonly OnboardingQuestionDefinition[] = [
  multi("genres", ONBOARDING_QUESTION_OPTIONS.musicGenres, undefined, true),
  single("equipment", ONBOARDING_QUESTION_OPTIONS.equipment),
  single("setLength", ONBOARDING_QUESTION_OPTIONS.setLength),
];
const photoQuestions: readonly OnboardingQuestionDefinition[] = [
  multi("styles", ONBOARDING_QUESTION_OPTIONS.photoStyles, undefined, true),
  single("deliverables", ONBOARDING_QUESTION_OPTIONS.deliverables),
  single("deliveryTime", ONBOARDING_QUESTION_OPTIONS.deliveryTime),
];
const beautyQuestions: readonly OnboardingQuestionDefinition[] = [
  multi("services", ONBOARDING_QUESTION_OPTIONS.beautyServices, undefined, true),
  single("workLocation", ONBOARDING_QUESTION_OPTIONS.workLocation),
  single("trial", ONBOARDING_QUESTION_OPTIONS.trial),
];
const danceQuestions: readonly OnboardingQuestionDefinition[] = [
  multi("styles", ONBOARDING_QUESTION_OPTIONS.danceStyles, undefined, true),
  single("format", ONBOARDING_QUESTION_OPTIONS.danceFormat, true),
  single("maxGroupSize", ONBOARDING_QUESTION_OPTIONS.maxGroupSize),
];
const decoratorQuestions: readonly OnboardingQuestionDefinition[] = [
  single("kind", ONBOARDING_QUESTION_OPTIONS.decoratorKind, true),
  multi("styles", ONBOARDING_QUESTION_OPTIONS.decoratorStyles, undefined, true),
  single("setupTime", ONBOARDING_QUESTION_OPTIONS.setupTime),
];
const hostQuestions: readonly OnboardingQuestionDefinition[] = [
  single("kind", ONBOARDING_QUESTION_OPTIONS.hostAnchorKind, true),
  multi("languages", ONBOARDING_QUESTION_OPTIONS.languages, undefined, true),
  single("format", ONBOARDING_QUESTION_OPTIONS.hostFormats, true),
];
const modelQuestions: readonly OnboardingQuestionDefinition[] = [
  single("kind", ONBOARDING_QUESTION_OPTIONS.modelKind, true),
  multi("shootTypes", ONBOARDING_QUESTION_OPTIONS.modelShootTypes, undefined, true),
];
const otherQuestions: readonly OnboardingQuestionDefinition[] = [
  single("kind", ONBOARDING_QUESTION_OPTIONS.otherKind, true),
  textQuestion("other", 20, 80),
];

export const ONBOARDING_CATEGORY_FOLLOW_UPS: Readonly<Record<OnboardingCategory, readonly OnboardingQuestionDefinition[]>> = {
  "music-and-bands": musicQuestions,
  "singers-and-vocalists": musicQuestions,
  "djs-and-instrumentalists": musicQuestions,
  "dance-and-choreography": danceQuestions,
  "photography-and-videography": photoQuestions,
  "mehendi-artists": beautyQuestions,
  "makeup-and-beauty": beautyQuestions,
  "saree-draping-and-styling": beautyQuestions,
  "painters-and-illustrators": [single("kind", ONBOARDING_QUESTION_OPTIONS.portraitKind, true)],
  "wall-art-and-murals": [single("kind", ONBOARDING_QUESTION_OPTIONS.muralKind, true)],
  "models-and-fashion-talent": modelQuestions,
  "tattoo-artists": [single("kind", ONBOARDING_QUESTION_OPTIONS.tattooKind, true)],
  "decorators-and-florists": decoratorQuestions,
  "emcees-and-event-hosts": hostQuestions,
  "other-creative-professionals": otherQuestions,
};

export const ONBOARDING_TATTOO_HYGIENE = TATTOO_CONFIRMATION_KEYS.map((key) => ({
  key,
  label: ONBOARDING_QUESTION_LABELS[key],
}));

export const ONBOARDING_CORE_QUESTIONS_PER_PAGE = 4;

export function getOnboardingQuestionPages(category: OnboardingCategory): OnboardingQuestionDefinition[][] {
  return [
    ONBOARDING_CORE_QUESTIONS.slice(0, ONBOARDING_CORE_QUESTIONS_PER_PAGE),
    ONBOARDING_CORE_QUESTIONS.slice(ONBOARDING_CORE_QUESTIONS_PER_PAGE),
    [...ONBOARDING_CATEGORY_FOLLOW_UPS[category]],
  ];
}

export function onboardingOptionLabel(value: string): string {
  return ONBOARDING_OPTION_LABELS[value]
    ?? value.split("_").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

export function isOnboardingQuestionAnswered(question: OnboardingQuestionDefinition, answer: unknown): boolean {
  if (question.kind === "single") return typeof answer === "string" && question.options.includes(answer);
  if (question.kind === "multi") {
    return Array.isArray(answer)
      && answer.length > 0
      && answer.length <= (question.maxSelections ?? question.options.length)
      && new Set(answer).size === answer.length
      && answer.every((value) => typeof value === "string" && question.options.includes(value));
  }
  return typeof answer === "string"
    && answer.trim().length >= question.minLength
    && answer.trim().length <= question.maxLength
    && (!question.plainText || !/[<>]/.test(answer));
}

export function getPublicSpecialtyChips(answers: unknown, category: string): string[] {
  if (!answers || typeof answers !== "object" || Array.isArray(answers) || !ONBOARDING_CATEGORIES.includes(category as OnboardingCategory)) {
    return [];
  }
  const record = answers as Record<string, unknown>;
  const categoryQuestions = ONBOARDING_CATEGORY_FOLLOW_UPS[category as OnboardingCategory];
  const chipQuestions = [
    ONBOARDING_CORE_QUESTIONS.find((question) => question.key === "eventSpecialties"),
    ...categoryQuestions.filter((question) => question.kind !== "text" && question.publicChip),
  ].filter((question): question is OnboardingQuestionDefinition => Boolean(question));
  const chips = new Set<string>();
  for (const question of chipQuestions) {
    const value = record[question.key];
    if (question.kind === "multi" && Array.isArray(value)) {
      for (const option of value) {
        if (typeof option === "string" && question.options.includes(option)) chips.add(onboardingOptionLabel(option));
      }
    } else if (question.kind === "single" && typeof value === "string" && question.options.includes(value)) {
      chips.add(onboardingOptionLabel(value));
    }
  }
  return [...chips];
}

export function getPublicEventSpecialtyChips(answers: unknown): string[] {
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return [];
  const question = ONBOARDING_CORE_QUESTIONS.find((item) => item.key === "eventSpecialties");
  const value = (answers as Record<string, unknown>).eventSpecialties;
  if (!question || question.kind !== "multi" || !Array.isArray(value)) return [];
  return [...new Set(value.flatMap((option) => (
    typeof option === "string" && question.options.includes(option) ? [onboardingOptionLabel(option)] : []
  )))];
}

const PRICE_BAND_LIMITS_PAISE: Readonly<Record<string, { min: number; max?: number }>> = {
  under_5k: { min: 0, max: 500_000 },
  "5k_to_15k": { min: 500_000, max: 1_500_000 },
  "15k_to_50k": { min: 1_500_000, max: 5_000_000 },
  above_50k: { min: 5_000_000 },
};

export function isOutsideTypicalPriceBand(pricePaise: number, typicalPriceBand: unknown): boolean {
  if (!Number.isInteger(pricePaise) || pricePaise < 0 || typeof typicalPriceBand !== "string") return false;
  const limits = PRICE_BAND_LIMITS_PAISE[typicalPriceBand];
  if (!limits) return false;
  return pricePaise < limits.min || (limits.max !== undefined && pricePaise >= limits.max);
}

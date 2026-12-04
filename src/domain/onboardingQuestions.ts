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

export const ONBOARDING_COMMON_QUESTION_KEYS = [
  "workStyle",
  "monthlyBookings",
  "eventSpecialties",
  "typicalPriceBand",
  "bookingStyle",
  "travelPreference",
  "replySpeed",
  "goal",
] as const;

export const ONBOARDING_QUESTION_LABELS: Readonly<Record<string, string>> = {
  workStyle: "How do you usually work?",
  monthlyBookings: "How many bookings do you usually take each month?",
  eventSpecialties: "Which events do you specialize in? Choose up to 3.",
  typicalPriceBand: "What is your typical price band?",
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
  sterileSingleUseNeedlesAndGloves: "I use sterile, single-use needles and gloves.",
  sanitizedEquipmentAndWorkspace: "I properly sanitize equipment and my workspace.",
  clients18OrAbove: "I only tattoo clients who are 18 or older.",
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
};

export function onboardingQuestionGroup(category: OnboardingCategory): OnboardingQuestionGroup {
  return ONBOARDING_CATEGORY_GROUPS[category];
}

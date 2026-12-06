import { z } from "zod";
import { addCalendarDays, istDateOnly, isDateOnly } from "./availability";
import { indianCities } from "./locations";
import { ONBOARDING_CATEGORIES } from "./onboardingQuestions";

export const GIG_VENUE_TYPES = ["indoor", "outdoor", "both", "online"] as const;
export const MIN_GIG_BUDGET_PAISE = 50_000;
export const MAX_GIG_BUDGET_PAISE = 1_000_000_000;
export const CLIENT_GIG_CONTACT_MESSAGE =
  "Please keep contact details out of your gig — they unlock after the booking is confirmed";

const plainText = (max: number) => z.string()
  .max(max)
  .transform((value) => value.replace(/<[^>]*>/g, "").replace(/[\u0000-\u001f\u007f]/g, " ").trim())
  .pipe(z.string().max(max));

function maxEventDate(today: string): string {
  const [year, month, day] = today.split("-").map(Number);
  const nextMonth = month + 18;
  const targetYear = year + Math.floor((nextMonth - 1) / 12);
  const targetMonth = (nextMonth - 1) % 12 + 1;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
}

function dateSchema(today: string) {
  const minimum = addCalendarDays(today, 2);
  const maximum = maxEventDate(today);
  return z.string().date().refine(
    (date) => date >= minimum && date <= maximum,
    `Choose a date between ${minimum} and ${maximum}.`,
  );
}

export function createGigPatchSchema(now = new Date(), deferDateRange = false) {
  const today = istDateOnly(now);
  const eventDate = deferDateRange ? z.string().date() : dateSchema(today);
  return z.object({
    title: plainText(80).optional(),
    description: plainText(2_000).optional(),
    category: z.enum(ONBOARDING_CATEGORIES).optional(),
    secondaryCategories: z.array(z.enum(ONBOARDING_CATEGORIES)).max(2).optional(),
    city: z.enum(indianCities).optional(),
    venueType: z.enum(GIG_VENUE_TYPES).optional(),
    eventDate: eventDate.optional(),
    startTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:mm time (IST).").optional(),
    durationHours: z.number().int().min(1).max(24).optional(),
    budgetMinPaise: z.number().int().min(MIN_GIG_BUDGET_PAISE).max(MAX_GIG_BUDGET_PAISE).optional(),
    budgetMaxPaise: z.number().int().min(MIN_GIG_BUDGET_PAISE).max(MAX_GIG_BUDGET_PAISE).optional(),
    headcount: z.number().int().min(1).max(50).optional(),
  }).strict().superRefine((patch, context) => {
    if (patch.budgetMinPaise !== undefined && patch.budgetMaxPaise !== undefined
      && patch.budgetMinPaise > patch.budgetMaxPaise) {
      context.addIssue({
        code: "custom",
        path: ["budgetMaxPaise"],
        message: "The maximum budget must be at least the minimum.",
      });
    } else if (patch.budgetMinPaise !== undefined && patch.budgetMaxPaise !== undefined
      && patch.budgetMaxPaise > patch.budgetMinPaise * 10) {
      context.addIssue({
        code: "custom",
        path: ["budgetMaxPaise"],
        message: "The maximum budget can't be more than 10 times the minimum.",
      });
    }
  });
}

export function createGigPublishSchema(now = new Date()) {
  return z.object({
    title: plainText(80).pipe(z.string().min(10, "Use a title of at least 10 characters.")),
    description: plainText(2_000).pipe(z.string().min(40, "Describe the event in at least 40 characters.")),
    category: z.enum(ONBOARDING_CATEGORIES),
    secondaryCategories: z.array(z.enum(ONBOARDING_CATEGORIES)).max(2).default([]),
    city: z.enum(indianCities),
    venueType: z.enum(GIG_VENUE_TYPES),
    eventDate: dateSchema(istDateOnly(now)),
    startTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:mm time (IST)."),
    durationHours: z.number().int().min(1).max(24),
    budgetMinPaise: z.number().int().min(MIN_GIG_BUDGET_PAISE).max(MAX_GIG_BUDGET_PAISE),
    budgetMaxPaise: z.number().int().min(MIN_GIG_BUDGET_PAISE).max(MAX_GIG_BUDGET_PAISE),
    headcount: z.number().int().min(1).max(50).optional(),
  }).strict().superRefine((gig, context) => {
    if (gig.budgetMinPaise > gig.budgetMaxPaise) {
      context.addIssue({
        code: "custom",
        path: ["budgetMaxPaise"],
        message: "The maximum budget must be at least the minimum.",
      });
    } else if (gig.budgetMaxPaise > gig.budgetMinPaise * 10) {
      context.addIssue({
        code: "custom",
        path: ["budgetMaxPaise"],
        message: "The maximum budget can't be more than 10 times the minimum.",
      });
    }
  });
}

export function gigPublishMissingFields(gig: Record<string, unknown>, now = new Date()): string[] {
  const parsed = createGigPublishSchema(now).safeParse({
    title: gig.title,
    description: gig.description,
    category: gig.category,
    secondaryCategories: gig.secondaryCategories ?? [],
    city: gig.city,
    venueType: gig.venueType,
    eventDate: gig.eventDate,
    startTime: gig.startTime,
    durationHours: gig.durationHours,
    budgetMinPaise: gig.budgetMinPaise,
    budgetMaxPaise: gig.budgetMaxPaise,
    ...(gig.headcount === undefined ? {} : { headcount: gig.headcount }),
  });
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => {
    const field = issue.path[0];
    const label = typeof field === "string"
      ? field.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`).replace(/^./, (letter) => letter.toUpperCase())
      : "Gig details";
    return `${label}: ${issue.message}`;
  });
}

export function isValidGigDate(value: string): boolean {
  return isDateOnly(value);
}

export type GigPostingPatch = z.input<ReturnType<typeof createGigPatchSchema>>;

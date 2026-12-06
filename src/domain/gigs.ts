import { getPublicEventSpecialtyChips } from "./onboardingQuestions";
import type { ApplicationStatus, CategorySlug, EventGig, GigApplication, GigStatus } from "../types/marketplace";
import { DUPLICATE_APPLICATION_MESSAGE } from "./applications";
import { DomainError } from "./errors";

export const GIG_STATUS_LABELS: Record<GigStatus, string> = {
  draft: "Draft",
  open: "Open",
  paused: "Paused",
  filled: "Filled",
  closed: "Closed",
};

const GIG_TRANSITIONS: Record<GigStatus, GigStatus[]> = {
  draft: ["closed"],
  open: ["paused", "closed"],
  paused: ["open", "closed"],
  filled: [],
  closed: [],
};

export function canTransitionGig(from: GigStatus, to: GigStatus): boolean {
  return GIG_TRANSITIONS[from].includes(to);
}

export function assertGigTransition(from: GigStatus, to: GigStatus): void {
  if (!canTransitionGig(from, to)) {
    throw new DomainError("invalid_transition", `A ${GIG_STATUS_LABELS[from].toLowerCase()} gig can't be marked ${GIG_STATUS_LABELS[to].toLowerCase()}.`);
  }
}

export type GigDraftInput = Omit<EventGig, "id" | "isSample" | "clientId" | "clientDisplayName" | "clientType" | "createdAt" | "updatedAt">;

/** Validate a gig before it can be published. Drafts may be incomplete. */
export function validateGigForPublish(gig: GigDraftInput, today: string): string[] {
  const problems: string[] = [];
  if (gig.title.trim().length < 6) problems.push("Give the gig a descriptive title (at least 6 characters).");
  if (!gig.eventType.trim()) problems.push("Add the event type.");
  if (gig.description.trim().length < 20) problems.push("Describe the gig in at least 20 characters.");
  if (!gig.eventDate) problems.push("Add the event date.");
  else if (gig.eventDate < today) problems.push("The event date can't be in the past.");
  if (gig.workingMode === "on_site" && !gig.city.trim()) problems.push("Add the city for an on-site gig.");
  if (gig.artistsNeeded < 1) problems.push("At least one artist is needed.");
  if (!gig.applicationDeadline) problems.push("Add an application deadline.");
  else if (gig.eventDate && gig.applicationDeadline > gig.eventDate) problems.push("The application deadline must be on or before the event date.");
  if (gig.budgetMode === "fixed" && !(gig.budgetMaxInr && gig.budgetMaxInr > 0)) problems.push("Add the fixed budget.");
  if (gig.budgetMode === "range") {
    if (!(gig.budgetMinInr && gig.budgetMinInr > 0) || !(gig.budgetMaxInr && gig.budgetMaxInr > 0)) problems.push("Add both ends of the budget range.");
    else if (gig.budgetMinInr > gig.budgetMaxInr) problems.push("The minimum budget can't be above the maximum.");
  }
  return problems;
}

export interface GigMatchInput {
  category: CategorySlug | string;
  city: string;
  eventType: string;
  budgetMinPaise: number | null;
  budgetMaxPaise: number | null;
}

export interface GigArtistMatchProfile {
  primaryCategory: CategorySlug | string;
  secondaryCategories: readonly (CategorySlug | string)[];
  city: string;
  serviceCities: readonly string[];
  quickAnswers?: Record<string, unknown> | null;
  eventSpecialtyChips?: readonly string[];
  typicalPriceBand?: string | null;
}

export interface GigMatchResult {
  score: number;
  reasons: string[];
  dateBookable: boolean;
}

const PRICE_BAND_LIMITS: Readonly<Record<string, { min: number; max?: number }>> = {
  under_5k: { min: 0, max: 500_000 },
  "5k_to_15k": { min: 500_000, max: 1_500_000 },
  "15k_to_50k": { min: 1_500_000, max: 5_000_000 },
  above_50k: { min: 5_000_000 },
};

function normalized(value: string): string {
  return value.toLowerCase().replace(/[_-]+/g, " ").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
}

function eventSpecialtyMatches(eventType: string, specialties: readonly string[]): boolean {
  const event = normalized(eventType);
  return specialties.some((specialty) => {
    const option = normalized(specialty);
    return option.length > 0 && (event.includes(option) || option.includes(event));
  });
}

export function scoreGigMatch(
  gig: GigMatchInput,
  artist: GigArtistMatchProfile | null,
  dateBookable = true,
): GigMatchResult {
  if (!artist) return { score: dateBookable ? 0 : -3, reasons: dateBookable ? [] : ["Date conflicts with your calendar"], dateBookable };
  let score = 0;
  const reasons: string[] = [];
  if (gig.category === artist.primaryCategory) {
    score += 3;
    reasons.push("Matches your category");
  } else if (artist.secondaryCategories.includes(gig.category)) {
    score += 2;
    reasons.push("Matches your category");
  }

  if (normalized(gig.city) && normalized(gig.city) === normalized(artist.city)) {
    score += 2;
    reasons.push("In your city");
  } else {
    const travelPreference = artist.quickAnswers?.travelPreference;
    const canTravelAnywhere = travelPreference === "anywhere_in_india";
    const canTravelNearby = travelPreference === "nearby_cities";
    if (artist.serviceCities.some((city) => normalized(city) === normalized(gig.city))
      || canTravelAnywhere
      || canTravelNearby) {
      score += 1;
      reasons.push("You can travel here");
    }
  }

  const band = PRICE_BAND_LIMITS[artist.typicalPriceBand ?? String(artist.quickAnswers?.typicalPriceBand ?? "")];
  const budgetMin = gig.budgetMinPaise ?? 0;
  const budgetMax = gig.budgetMaxPaise;
  if (band && budgetMax !== null && budgetMax >= band.min && (band.max === undefined || budgetMin < band.max)) {
    score += 1;
    reasons.push("Budget fits your usual range");
  }

  const specialties = [
    ...(artist.eventSpecialtyChips ?? []),
    ...getPublicEventSpecialtyChips(artist.quickAnswers),
  ];
  if (eventSpecialtyMatches(gig.eventType, specialties)) {
    score += 1;
    reasons.push("Matches your event type");
  }

  if (!dateBookable) {
    score -= 3;
    reasons.push("Date conflicts with your calendar");
  }
  return { score, reasons, dateBookable };
}

export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  submitted: "Submitted",
  shortlisted: "Shortlisted",
  in_negotiation: "In negotiation",
  accepted: "Accepted",
  declined: "Declined",
  withdrawn: "Withdrawn",
};

export const APPLICATION_DECLINE_REASON_KEYS = ["budget", "style", "availability", "chose_someone_else", "other"] as const;
export type ApplicationDeclineReason = (typeof APPLICATION_DECLINE_REASON_KEYS)[number];
export const APPLICATION_DECLINE_REASONS: Record<ApplicationDeclineReason, string> = {
  budget: "Budget",
  style: "Style",
  availability: "Availability",
  chose_someone_else: "Chose someone else",
  other: "Other",
};

/** Who may move an application where. Clients act on applications to their gigs; artists withdraw their own. */
const APPLICATION_TRANSITIONS: Record<ApplicationStatus, { to: ApplicationStatus; by: "client" | "artist" | "system" }[]> = {
  submitted: [
    { to: "shortlisted", by: "client" },
    { to: "in_negotiation", by: "system" },
    { to: "declined", by: "client" },
    { to: "withdrawn", by: "artist" },
  ],
  shortlisted: [
    { to: "in_negotiation", by: "system" },
    { to: "declined", by: "client" },
    { to: "withdrawn", by: "artist" },
  ],
  in_negotiation: [
    { to: "accepted", by: "system" },
    { to: "declined", by: "client" },
    { to: "withdrawn", by: "artist" },
  ],
  accepted: [],
  declined: [],
  withdrawn: [],
};

export function assertApplicationTransition(
  from: ApplicationStatus,
  to: ApplicationStatus,
  by: "client" | "artist" | "system",
): void {
  const ok = APPLICATION_TRANSITIONS[from].some((t) => t.to === to && (t.by === by || by === "system"));
  if (!ok) {
    throw new DomainError(
      "invalid_transition",
      `An application that is ${APPLICATION_STATUS_LABELS[from].toLowerCase()} can't be marked ${APPLICATION_STATUS_LABELS[to].toLowerCase()}.`,
    );
  }
}

export function assertCanApply(params: {
  gig: Pick<EventGig, "id" | "status" | "applicationDeadline" | "clientId">;
  artistProfileId: string;
  artistUserId: string;
  existing: readonly Pick<GigApplication, "gigId" | "artistProfileId">[];
  today: string;
}): void {
  const { gig, artistProfileId, artistUserId, existing, today } = params;
  if (gig.status !== "open") throw new DomainError("invalid_transition", "This gig is not accepting applications.");
  if (gig.applicationDeadline && gig.applicationDeadline < today) throw new DomainError("expired", "The application deadline for this gig has passed.");
  if (gig.clientId === artistUserId) throw new DomainError("forbidden", "You can't apply to your own gig.");
  // One application per gig and artist, including withdrawn ones.
  const duplicate = existing.some((a) => a.gigId === gig.id && a.artistProfileId === artistProfileId);
  if (duplicate) throw new DomainError("duplicate", DUPLICATE_APPLICATION_MESSAGE);
}

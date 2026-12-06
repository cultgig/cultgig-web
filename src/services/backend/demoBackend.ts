/**
 * DEMO BACKEND — browser-local, single-device simulation of the Cultgig server.
 *
 * It is NOT production authentication or storage. It exists so the full marketplace can be tested
 * before production authentication, email and payments are configured. It deliberately behaves like a trusted
 * server: every mutation re-reads the persisted database, checks the signed-in user, enforces the
 * domain rules in src/domain, and returns only data the viewer may see.
 *
 * What it never does: send email, collect or simulate a successful payment, or claim to be secure.
 */
import { READ_ONLY_MESSAGE } from "@/domain/safety";
import { assertCanCancel, computeRefund } from "@/domain/cancellation";
import { ARTIST_SEARCH_COUNT_CAP, ARTIST_SEARCH_MAX_LIMIT, type SearchFacets } from "../../domain/artistSearch";
import { orderClientNextActions, type ClientNextAction } from "../../domain/clientDashboard";
import { artistToCard } from "../../features/discovery/cardDto";
import { defaultArtistFilters, filterArtists, type ArtistSort } from "../../features/discovery/filterArtists";
import { demoDashboard } from "./demoDashboard";
import { normaliseContactPhone } from "@/domain/phone";
import { assertRating, canWriteReply, publicReviewText, REPLY_TEXT_MAX, REPORT_REASON_MAX, REVIEW_PAGE_SIZE, REVIEW_TEXT_MAX } from "@/domain/reviews";
import type { MyReview, ReviewCursor } from "./types";
import type { ClientInquiry } from "@/domain/inquiries";
import type { PortfolioItem, Review } from "@/types/marketplace";
import {
  MAX_SAVED_ARTISTS,
  PROFILE_AVAILABILITY_DAYS,
  PROFILE_PORTFOLIO_PAGE,
  PROFILE_REVIEW_PAGE,
  type PortfolioCursor,
  type PublicArtistProfileDto,
  type PublicPortfolioItem,
  type PublicReview,
} from "@/domain/publicProfile";
import { DEMO_DATA_VERSION, createDemoSeed, defaultSettings, type DemoDatabase } from "../../data/demoSeed";
import { assertApplicationDraft, COVER_NOTE_MAX, DAILY_APPLICATION_LIMIT } from "../../domain/applications";
import { OFFER_EXPIRY_HOURS } from "../../domain/timers";
import {
  assertTransition,
  BOOKING_STATUS_LABELS,
  bookingActions,
  bookingRoleFor,
  canRevealContacts,
  canTransition,
  isOfferStage,
  type BookingActor,
} from "../../domain/bookings";
import { canPublish } from "../../domain/canPublish";
import { addCalendarDays, calendarDayDistance, isDateBookable, istDateOnly, istDateTimeToDate } from "../../domain/availability";
import { isValidArtistSlug, slugifyArtistName } from "../../domain/artistSlug";
import { DomainError } from "../../domain/errors";
import { LEGAL_VERSIONS } from "../../domain/legalVersions";
import {
  CITY_OTHER, CLIENT_BUDGET_BANDS, CLIENT_STATES, CLIENT_TYPES, CLIENT_TYPES_WITH_ORGANISATION,
  quickAnswersError, stateForCity, validOtherCity, type ClientType,
} from "../../domain/clientOnboardingQuestions";
import { ONBOARDING_CATEGORIES } from "../../domain/onboardingQuestions";
import { SUPPORT_CATEGORIES } from "../../types/marketplace";
import {
  assertApplicationTransition,
  assertCanApply,
  assertGigTransition,
  scoreGigMatch,
  validateGigForPublish,
  type ApplicationDeclineReason,
} from "../../domain/gigs";
import { CLIENT_GIG_CONTACT_MESSAGE, createGigPatchSchema, gigPublishMissingFields } from "../../domain/gigPosting";
import { INQUIRY_DECLINE_REASONS, INQUIRY_EXPIRY_DAYS, DAILY_INQUIRY_LIMIT, recordReplySample } from "../../domain/inquiries";
import { findContactDetails, maskMessage, maskPreBookingMessage } from "../../domain/masking";
import { formatPaise } from "../../domain/money";
import { computeBookingFees } from "../../domain/fees";
import { maskPayoutMethod, normalisePayoutMethod } from "../../domain/payouts";
import { MEDIA_LIMITS } from "../../domain/mediaLimits";
import { parsePortfolioLink } from "../../domain/portfolioLinks";
import {
  createProposal,
  participantRole,
  respondToProposal as respondRule,
  withdrawProposal as withdrawRule,
  type ProposalActor,
} from "../../domain/proposals";
import type {
  ArtistProfile,
  CategorySlug,
  EventGig,
  BookingLifecycleStatus,
  BookingRecord,
  GigApplication,
  ChatMessage,
  ConversationThread,
  MarketplaceNotification,
  MarketplaceRole,
  NotificationKind,
  UserAccount,
  ServicePackage,
} from "../../types/marketplace";
import type { KeyValueStore } from "../storage";
import { createDemoAdmin } from "./adminApi";
import { compressImage, readMediaDuration, validateDuration, validateMediaFile } from "../media";
import type {
  AuthApi,
  Backend,
  BookingListItem,
  BookingCancellationPreview,
  ClientDashboard,
  MarketplaceApi,
  MarketplaceSnapshot,
  OnboardingProgress,
  ClientOnboardingProgress,
  OpenGigFilters,
  OpenGigPage,
  PayoutSettings,
  OnboardingService,
  ArtistProfilePatch,
  ArtistAvailability,
  ArtistAvailabilityRules,
  ClientReview,
  ClientReviewPage,
  ArtistGig,
  ArtistInquiry,
  ChatConversationListItem,
  ChatMessagePage,
  ClientGigDetail,
  ClientGigPage,
  GigApplicantPage,
  GigApplicantSort,
  ManagedService,
  PublicArtistResult,
  PublicAvailability,
  SlugAvailability,
  ServiceInput,
  ServiceUnit,
  UploadedMedia,
  InquiryResponseInput,
  InquiryResponseResult,
  ClientGigCounts,
} from "./types";

export const DEMO_DB_KEY = "cultgig.demo.db";
export const DEMO_SESSION_KEY = "cultgig.demo.session";

export interface DemoBackendOptions {
  store: KeyValueStore;
  clock?: () => Date;
  idFactory?: (prefix: string) => string;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function defaultId(prefix: string): string {
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 12) : Math.random().toString(36).slice(2, 14);
  return `${prefix}-${rand}`;
}

async function sha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function slugify(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "artist";
}

const demoMyReview = (review: Review): MyReview => ({
  id: review.id,
  reviewerName: "Verified client",
  rating: review.ratings.overall,
  text: review.text,
  reply: review.reply ?? "",
  createdAt: review.createdAt,
  repliedAt: review.repliedAt ?? null,
  reported: review.status === "reported",
});

function clean(text: string, max = 4000): string {
  return text.replace(/\u0000/g, "").trim().slice(0, max);
}

function validateManagedService(service: ServiceInput): void {
  if (service.title.trim().length < 3 || service.title.trim().length > 60) {
    throw new DomainError("invalid_input", "Service titles must be 3 to 60 characters.");
  }
  if (service.description.length > 600) {
    throw new DomainError("invalid_input", "Descriptions can be up to 600 characters.");
  }
  if (!Number.isInteger(service.basePricePaise) || service.basePricePaise < 10_000 || service.basePricePaise > 1_000_000_000) {
    throw new DomainError("invalid_input", "Set a whole-paise price between ₹100 and ₹1 crore.");
  }
  if (service.unit === "per_hour" && (!Number.isInteger(service.minHours) || (service.minHours ?? 0) < 1)) {
    throw new DomainError("invalid_input", "Hourly services need a minimum of at least one hour.");
  }
  if (service.inclusions.length > 8 || service.inclusions.some((item) => item.trim().length < 1 || item.trim().length > 80)) {
    throw new DomainError("invalid_input", "Add up to eight inclusions, each no longer than 80 characters.");
  }
  if (
    service.addOns.length > 6
    || service.addOns.some((item) => item.title.trim().length < 3 || item.title.trim().length > 60
      || !Number.isInteger(item.pricePaise) || item.pricePaise < 10_000 || item.pricePaise > 1_000_000_000)
  ) {
    throw new DomainError("invalid_input", "Add up to six add-ons with valid titles and prices.");
  }
  if (!Number.isInteger(service.travelFeePaise) || service.travelFeePaise < 0 || service.travelFeePaise > 1_000_000_000) {
    throw new DomainError("invalid_input", "Travel fees must be a non-negative whole-paise amount.");
  }
}

function toManagedService(pkg: ServicePackage): ManagedService {
  const unit = pkg.unit ?? "per_event";
  return {
    id: pkg.id,
    title: pkg.title,
    description: pkg.description,
    category: pkg.category,
    basePricePaise: pkg.basePricePaise ?? Math.max(10_000, Math.round((pkg.priceInr ?? 100) * 100)),
    unit,
    ...(pkg.minHours === undefined ? {} : { minHours: pkg.minHours }),
    ...(pkg.durationMinutes === undefined ? {} : { durationMinutes: pkg.durationMinutes }),
    inclusions: pkg.inclusions,
    addOns: pkg.addOns ?? [],
    travelFeePaise: pkg.travelFeePaise ?? 0,
    isActive: pkg.isActive !== false,
  };
}

function managedToPackage(service: ServiceInput, serviceId: string, isActive: boolean): ServicePackage {
  const unitPricing: Record<ServiceUnit, ServicePackage["pricingMode"]> = {
    per_event: "fixed_package",
    per_hour: "starting_at",
    per_day: "starting_at",
    per_piece: "starting_at",
  };
  const duration = service.durationMinutes
    ? `${service.durationMinutes} minutes`
    : service.unit === "per_hour"
      ? `${service.minHours ?? 1}+ hours`
      : service.unit === "per_day"
        ? "per day"
        : service.unit === "per_piece"
          ? "per piece"
          : "per event";
  return {
    id: serviceId,
    title: service.title.trim(),
    description: service.description.trim(),
    category: service.category,
    format: "on_site",
    pricingMode: unitPricing[service.unit],
    duration,
    inclusions: service.inclusions,
    exclusions: [],
    priceInr: service.basePricePaise / 100,
    basePricePaise: service.basePricePaise,
    unit: service.unit,
    ...(service.minHours === undefined ? {} : { minHours: service.minHours }),
    ...(service.durationMinutes === undefined ? {} : { durationMinutes: service.durationMinutes }),
    addOns: service.addOns,
    travelFeePaise: service.travelFeePaise,
    isActive,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function demoOnboardingServices(value: unknown): OnboardingService[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const unit = entry.unit;
    if (
      typeof entry.title !== "string"
      || typeof entry.category !== "string"
      || typeof entry.description !== "string"
      || typeof entry.basePricePaise !== "number"
      || (unit !== "per_event" && unit !== "per_hour" && unit !== "per_day" && unit !== "per_piece")
    ) return [];
    const inclusions = Array.isArray(entry.inclusions)
      ? entry.inclusions.filter((item): item is string => typeof item === "string")
      : [];
    const addOns = Array.isArray(entry.addOns)
      ? entry.addOns.flatMap((item) => (
        isRecord(item) && typeof item.title === "string" && typeof item.pricePaise === "number"
          ? [{ title: item.title, pricePaise: item.pricePaise }]
          : []
      ))
      : [];
    return [{
      ...(typeof entry.id === "string" ? { id: entry.id } : {}),
      ...(typeof entry._id === "string" ? { _id: entry._id } : {}),
      title: entry.title,
      category: entry.category,
      description: entry.description,
      basePricePaise: entry.basePricePaise,
      unit,
      inclusions,
      addOns,
      travelFeePaise: typeof entry.travelFeePaise === "number" ? entry.travelFeePaise : 0,
      isActive: entry.isActive !== false,
    }];
  });
}

/**
 * Copy only allow-listed keys from untrusted input. Prevents mass assignment of protected fields
 * (ids, owners, status, sample flags) by a tampered request — TypeScript types don't exist at runtime.
 */
function pick<T extends object, K extends keyof T>(input: Partial<T>, keys: readonly K[]): Partial<Pick<T, K>> {
  const out: Partial<Pick<T, K>> = {};
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(input, key) && input[key] !== undefined) out[key] = input[key] as T[K];
  }
  return out;
}

const ARTIST_EDITABLE = [
  "slug", "displayName", "tagline", "primaryCategory", "secondaryCategories", "city", "state", "travelCities", "travelRadiusKm", "workingMode",
  "artistFormat", "experienceYears", "languages", "bio", "equipmentNotes", "avatarUrl", "coverUrl", "socials",
] as const satisfies readonly (keyof ArtistProfilePatch)[];

const PORTFOLIO_EDITABLE = ["title", "caption"] as const;

const GIG_EDITABLE = [
  "title", "category", "eventType", "description", "eventDate", "startTime", "endTime", "city", "venueArea", "workingMode",
  "artistsNeeded", "durationSummary", "requirements", "deliverables", "specialInstructions", "references", "equipmentAndSpaceNotes",
  "budgetMode", "budgetMinInr", "budgetMaxInr", "travelCovered", "applicationDeadline", "experiencePreference", "locationPreference",
] as const satisfies readonly (keyof EventGig)[];

function demoPortfolioItem(item: PortfolioItem): PublicPortfolioItem {
  return {
    id: item.id,
    kind: item.type === "image" || item.type === "video" || item.type === "audio" ? item.type : "link",
    title: item.title,
    caption: item.caption,
    publicId: "",
    url: item.mediaUrl,
    posterUrl: item.posterUrl ?? "",
    durationSec: item.durationSec ?? null,
  };
}

function demoReview(review: Review): PublicReview {
  return { id: review.id, rating: review.ratings.overall, text: review.text, artistReply: review.reply ?? "", createdAt: review.createdAt };
}

export function createDemoBackend({ store, clock = () => new Date(), idFactory = defaultId }: DemoBackendOptions): Backend {
  const uploadedMediaByPublicId = new Map<string, UploadedMedia>();
  const listeners = new Set<() => void>();
  const now = () => clock().toISOString();
  const today = () => clock().toISOString().slice(0, 10);
  const id = idFactory;

  function emit() {
    listeners.forEach((l) => l());
  }

  function load(): DemoDatabase {
    const existing = store.read<DemoDatabase>(DEMO_DB_KEY);
    if (existing && existing.version === DEMO_DATA_VERSION) return existing;
    const seeded = createDemoSeed(clock());
    store.write(DEMO_DB_KEY, seeded);
    return seeded;
  }

  function save(db: DemoDatabase) {
    store.write(DEMO_DB_KEY, db);
  }

  function sessionUserId(): string | null {
    return store.read<{ userId: string }>(DEMO_SESSION_KEY)?.userId ?? null;
  }

  function setSession(userId: string | null) {
    if (userId) store.write(DEMO_SESSION_KEY, { userId });
    else store.remove(DEMO_SESSION_KEY);
  }

  function requireViewer(db: DemoDatabase): UserAccount {
    const viewer = viewerFrom(db);
    if (!viewer) throw new DomainError("unauthenticated", "Sign in to continue.");
    return viewer;
  }

  const demoPayoutSettings = (userId: string): PayoutSettings => ({
    mode: "manual",
    method: store.read<PayoutSettings["method"]>(`cultgig-demo-payout:${userId}`),
    setupStatus: null,
  });

  function viewerFrom(db: DemoDatabase): UserAccount | null {
    const uid = sessionUserId();
    return uid ? db.users.find((u) => u.id === uid) ?? null : null;
  }

  function clientCategories(db: DemoDatabase, userId: string): string[] {
    const answers = db.clientOnboarding?.[userId]?.quickAnswers.c2;
    return Array.isArray(answers) ? answers : [];
  }
  type ClientOnboardingState = NonNullable<DemoDatabase["clientOnboarding"]>[string];
  function clientStepsDone(state: ClientOnboardingState): boolean[] {
    const needsOrganisation = CLIENT_TYPES_WITH_ORGANISATION.includes(state.clientType as ClientType);
    const about = Boolean(state.displayName && state.clientType && state.city && state.state && (!needsOrganisation || state.organisationName));
    return [state.step >= 1, about, state.step >= 3, state.step >= 4, state.termsAccepted];
  }
  function clientMissing(state: ClientOnboardingState) {
    const missing: { item: string; label: string }[] = [];
    if (!state.displayName) missing.push({ item: "displayName", label: "Your name" });
    if (!state.clientType) missing.push({ item: "clientType", label: "Who you are hiring for" });
    else if (CLIENT_TYPES_WITH_ORGANISATION.includes(state.clientType as ClientType) && !state.organisationName) missing.push({ item: "organisationName", label: "Organisation name" });
    if (!state.city) missing.push({ item: "city", label: "Your city" });
    if (!state.termsAccepted) missing.push({ item: "terms", label: "Accept the Terms, Privacy Policy and Client Agreement" });
    return missing;
  }
  function clientProgress(db: DemoDatabase, viewer: UserAccount): ClientOnboardingProgress {
    const state = db.clientOnboarding?.[viewer.id] ?? {
      step: 0, completedAt: null, displayName: "", clientType: "", organisationName: "", city: "", state: "",
      quickAnswers: {}, firstEventDate: "", termsAccepted: false,
    };
    const done = clientStepsDone(state);
    const open = done.findIndex((ok) => !ok);
    const categories = Array.isArray(state.quickAnswers.c2) ? state.quickAnswers.c2 : [];
    const budgetBand = typeof state.quickAnswers.c4 === "string" ? state.quickAnswers.c4 : null;
    return {
      step: open === -1 ? 5 : open + 1,
      totalSteps: 5,
      completedSteps: done.flatMap((ok, index) => (ok ? [index + 1] : [])),
      missing: clientMissing(state),
      completed: Boolean(state.completedAt),
      answers: {
        displayName: state.displayName || viewer.displayName,
        clientType: state.clientType || null,
        organisationName: state.organisationName,
        cityChoice: !state.city ? "" : stateForCity(state.city) ? state.city : CITY_OTHER,
        city: state.city,
        state: state.state,
        quickAnswers: state.quickAnswers,
        categories,
        budgetBand,
        firstEventDate: state.firstEventDate,
        termsAccepted: state.termsAccepted,
      },
      prefill: {
        city: state.city,
        categories,
        eventTypes: Array.isArray(state.quickAnswers.c3) ? state.quickAnswers.c3 : [],
        budgetBand,
      },
    };
  }

  /** Run a mutation as the signed-in user against the latest persisted database. */
  function mutate<T>(fn: (db: DemoDatabase, viewer: UserAccount) => T): T {
    const db = load();
    const viewer = viewerFrom(db);
    if (!viewer) throw new DomainError("unauthenticated", "Please sign in to continue.");
    const result = fn(db, viewer);
    save(db);
    emit();
    return result;
  }

  function notify(db: DemoDatabase, userId: string, kind: NotificationKind, title: string, detail: string, path: string) {
    const n: MarketplaceNotification = { id: id("ntf"), userId, kind, title, detail, path, read: false, createdAt: now() };
    db.notifications.unshift(n);
  }

  function audit(db: DemoDatabase, actorUserId: string | null, action: string, entityType: string, entityId: string, detail = "") {
    db.auditEvents.unshift({ id: id("audit"), actorUserId, action, entityType, entityId, detail, createdAt: now() });
    if (db.auditEvents.length > 500) db.auditEvents.length = 500;
  }

  function ensureRole(viewer: UserAccount, role: MarketplaceRole) {
    if (!viewer.roles.includes(role)) viewer.roles = [...viewer.roles, role];
  }

  /** The thread for an application: the cover note opens it and the quote is Proposal v1. */
  function openApplicationThread(db: DemoDatabase, gig: EventGig, app: GigApplication, note: string): ConversationThread {
    const profile = db.artistProfiles.find((p) => p.id === app.artistProfileId);
    const artistUser = db.users.find((u) => u.id === app.artistUserId);
    const client = db.users.find((u) => u.id === gig.clientId);
    if (!profile || !artistUser) throw new DomainError("not_found", "Artist not found.");
    const ts = now();
    const thread: ConversationThread = {
      id: id("conv"),
      isSample: false,
      subject: gig.title,
      clientUserId: gig.clientId,
      clientName: client?.displayName ?? gig.clientDisplayName,
      artistUserId: artistUser.id,
      artistProfileId: profile.id,
      artistName: profile.displayName,
      artistSlug: profile.slug,
      category: gig.category,
      city: gig.city,
      gigId: gig.id,
      applicationId: app.id,
      inquiry: null,
      bookingId: null,
      messages: [],
      proposals: [],
      lastReadAt: {},
      createdAt: ts,
      updatedAt: ts,
    };
    thread.messages.push({ id: id("msg"), conversationId: thread.id, senderUserId: artistUser.id, senderRole: "artist", senderName: profile.displayName, body: app.message, proposalId: null, createdAt: app.createdAt });
    const { created, proposals } = createProposal({
      thread,
      actor: { userId: artistUser.id, role: "artist", name: profile.displayName },
      draft: {
        amountPaise: app.quotedAmountPaise + app.travelCostPaise,
        eventDate: gig.eventDate,
        duration: gig.durationSummary || "As per gig brief",
        deliverables: app.scopeSummary || gig.deliverables,
        inclusions: app.scopeSummary ? [app.scopeSummary] : [],
        exclusions: [],
        travelNotes: app.travelCostPaise ? `Includes travel ${formatPaise(app.travelCostPaise)}. ${app.equipmentNotes}` : app.equipmentNotes,
        cancellationTerms: "To be agreed in this conversation.",
        validUntil: app.validUntil >= today() ? app.validUntil : today(),
      },
      id: id("prop"),
      now: ts,
      today: today(),
    });
    thread.proposals = proposals;
    systemMessage(thread, note, created.id);
    db.conversations.unshift(thread);
    app.conversationId = thread.id;
    return thread;
  }

  function ownArtistProfile(db: DemoDatabase, viewer: UserAccount): ArtistProfile {
    const profile = db.artistProfiles.find((p) => p.ownerUserId === viewer.id);
    if (!profile) throw new DomainError("not_found", "Create your artist profile first.");
    return profile;
  }

  function toArtistGig(db: DemoDatabase, gig: EventGig, artist: ArtistProfile): ArtistGig {
    const client = db.users.find((user) => user.id === gig.clientId);
    const applications = db.applications.filter((application) => application.gigId === gig.id && application.artistProfileId === artist.id);
    const dateBookable = !artist.unavailableDates.includes(gig.eventDate);
    const match = scoreGigMatch({
      category: gig.category,
      city: gig.city,
      eventType: gig.eventType,
      budgetMinPaise: gig.budgetMinInr === null ? null : Math.round(gig.budgetMinInr * 100),
      budgetMaxPaise: gig.budgetMaxInr === null ? null : Math.round(gig.budgetMaxInr * 100),
    }, {
      primaryCategory: artist.primaryCategory,
      secondaryCategories: artist.secondaryCategories,
      city: artist.city,
      serviceCities: artist.travelCities,
      eventSpecialtyChips: artist.eventSpecialtyChips,
      typicalPriceBand: artist.typicalPriceBand,
    }, dateBookable);
    const { clientId: _clientId, clientType: _clientType, ...publicGig } = gig;
    return {
      ...publicGig,
      clientDisplayName: client?.displayName.split(/\s+/)[0] ?? "Client",
      clientGigCount: db.gigs.filter((item) => item.clientId === gig.clientId).length,
      matchScore: match.score,
      matchReasons: match.reasons,
      saved: db.savedGigs.some((saved) => saved.artistUserId === artist.ownerUserId && saved.gigId === gig.id),
      applied: applications.length > 0,
      dateBookable,
      ...(!dateBookable ? { dateConflictReason: "Date conflicts with your calendar" } : {}),
    };
  }

  let demoOnboarding: OnboardingProgress | null = null;
  let demoAvailabilityRules: ArtistAvailabilityRules = {
    weekly: Array.from({ length: 7 }, (_, day) => ({ day, available: day >= 1 && day <= 5 })),
    leadTimeDays: 0,
    maxBookingsPerDay: 1,
  };

  /** The unpublished profile that a first run through onboarding leaves behind. */
  function draftProfileFrom(onboarding: OnboardingProgress, viewer: UserAccount): ArtistProfile {
    const { profile, services, availability } = onboarding;
    const packages = services.map((service) => managedToPackage(
      { ...service, category: service.category as CategorySlug },
      id("service"),
      service.isActive !== false,
    ));
    const prices = packages.flatMap((pkg) => pkg.priceInr === null ? [] : [pkg.priceInr]);
    const displayName = clean(profile.displayName || viewer.displayName, 80);
    const profileId = id("artist");
    if (profile.avatar.url) viewer.avatarUrl = profile.avatar.url;
    return {
      id: profileId,
      ownerUserId: viewer.id,
      slug: `${slugify(displayName)}-${profileId.slice(-4)}`,
      isSample: false,
      published: false,
      displayName,
      tagline: clean(profile.tagline, 140),
      primaryCategory: profile.primaryCategory as CategorySlug,
      secondaryCategories: [],
      artistFormat: "solo",
      experienceYears: profile.experienceYears,
      languages: profile.languages,
      bio: clean(profile.bio, 2000),
      city: clean(profile.city, 60),
      packages,
      portfolio: [],
      pricingMode: packages[0]?.pricingMode ?? "quote_required",
      startingPriceInr: prices.length ? Math.min(...prices) : null,
      priceMaxInr: prices.length > 1 ? Math.max(...prices) : null,
      unavailableDates: [],
      travelRadiusKm: 0,
      travelCities: [],
      workingMode: "on_site",
      equipmentNotes: "",
      avatarUrl: profile.avatar.url || viewer.avatarUrl,
      avatarAlt: `${displayName}, profile photo`,
      coverUrl: profile.cover.url || profile.avatar.url || viewer.avatarUrl,
      coverAlt: "",
      createdAt: now(),
      updatedAt: now(),
    };
  }

  function artistPublishGate(profile: ArtistProfile, viewer: UserAccount) {
    const accepted = demoOnboarding?.consents.termsAccepted
      && demoOnboarding.consents.privacyAccepted;
    return canPublish({
      displayName: profile.displayName,
      primaryCategory: profile.primaryCategory,
      city: profile.city,
      avatar: profile.avatarUrl ? { url: profile.avatarUrl } : null,
      tagline: profile.tagline,
      bio: profile.bio,
      activePortfolioItems: profile.portfolio.length,
      services: profile.packages.map((pkg) => ({
        isActive: true,
        basePricePaise: pkg.priceInr === null ? null : Math.round(pkg.priceInr * 100),
      })),
      consents: accepted || viewer.onboarding.artist === "complete"
        ? {
            termsAt: profile.createdAt,
            privacyAt: profile.createdAt,
            artistAgreementAt: profile.createdAt,
            adultConfirmedAt: profile.createdAt,
            termsVersion: LEGAL_VERSIONS.terms,
            privacyVersion: LEGAL_VERSIONS.privacy,
            artistAgreementVersion: LEGAL_VERSIONS.artistAgreement,
          }
        : {
            termsAt: null,
            privacyAt: null,
            artistAgreementAt: null,
            adultConfirmedAt: null,
            termsVersion: "",
            privacyVersion: "",
            artistAgreementVersion: "",
          },
      tattooHygieneConfirmedAt: profile.tattooHygieneConfirmedAt ?? null,
    });
  }

  function findConversation(db: DemoDatabase, conversationId: string, viewer: UserAccount): ConversationThread {
    const thread = db.conversations.find((c) => c.id === conversationId);
    // Same error for missing and forbidden so IDs can't be probed.
    if (!thread || !participantRole(thread, viewer.id)) throw new DomainError("not_found", "Conversation not found.");
    return thread;
  }

  function ownDemoReview(db: DemoDatabase, reviewId: string, viewer: UserAccount) {
    const profile = db.artistProfiles.find((a) => a.ownerUserId === viewer.id);
    const review = db.reviews.find((r) => r.id === reviewId && r.artistProfileId === profile?.id && r.status !== "removed");
    if (!review) throw new DomainError("not_found", "Review not found.");
    return review;
  }

  function findBooking(db: DemoDatabase, bookingId: string, viewer: UserAccount): BookingRecord {
    const booking = db.bookings.find((b) => b.id === bookingId);
    if (!booking || !bookingRoleFor(booking, viewer.id)) throw new DomainError("not_found", "Booking not found.");
    return booking;
  }

  function moveBooking(db: DemoDatabase, booking: BookingRecord, viewer: UserAccount, to: BookingLifecycleStatus, reason?: string) {
    const role = bookingRoleFor(booking, viewer.id)!;
    assertTransition(booking, to, role, reason);
    const ts = now();
    booking.status = to;
    booking.updatedAt = ts;
    if (to === "cancelled") booking.cancellationReason = clean(reason ?? "", 600);
    booking.timeline.push({ id: id("tl"), status: to, actorUserId: viewer.id, actorName: viewer.displayName, note: clean(reason ?? "", 600), createdAt: ts });
    const thread = db.conversations.find((c) => c.id === booking.conversationId);
    if (thread) systemMessage(thread, `${viewer.displayName} moved the booking to "${BOOKING_STATUS_LABELS[to]}".${reason ? ` Reason: ${clean(reason, 300)}` : ""}`);
    const other = role === "client" ? booking.artistUserId : booking.clientUserId;
    notify(db, other, "booking", `Booking ${BOOKING_STATUS_LABELS[to].toLowerCase()}`, booking.title, `/bookings/${booking.id}`);
    if (to === "completed") notify(db, booking.clientUserId, "review", "How did it go?", `Leave a review for ${booking.artistName}`, `/bookings/${booking.id}`);
    audit(db, viewer.id, `booking.${to}`, "booking", booking.id, reason ?? "");
  }

  function fileDemoReport(db: DemoDatabase, booking: BookingRecord, viewer: UserAccount, details: string) {
    db.reports.unshift({ id: id("report"), reporterUserId: viewer.id, targetType: "booking", targetId: booking.id, reason: "booking_problem", details: clean(details, 2_000), status: "open", createdAt: now() });
  }

  function fileProblem(db: DemoDatabase, booking: BookingRecord, viewer: UserAccount, reason: string): { disputed: boolean } {
    const details = clean(reason, 500);
    if (details.length < 5) throw new DomainError("invalid_input", "Describe the problem in 5 to 500 characters.");
    if (isOfferStage(booking.status)) throw new DomainError("invalid_transition", "Nothing is booked yet. Use the report option in your conversation.");
    const open = db.reports.some((r) => r.reporterUserId === viewer.id && r.targetType === "booking" && r.targetId === booking.id && r.status === "open");
    if (!open) {
      db.reports.unshift({ id: id("report"), reporterUserId: viewer.id, targetType: "booking", targetId: booking.id, reason: "booking_problem", details, status: "open", createdAt: now() });
      db.supportTickets.unshift({ id: id("ticket"), userId: viewer.id, role: viewer.activeRole, subject: "Problem with a booking", category: "booking", message: details, bookingId: booking.id, masked: false, status: "open", createdAt: now() });
    }
    if (booking.status === "completed" || !canTransition(booking, "disputed", bookingRoleFor(booking, viewer.id)!)) return { disputed: booking.status === "disputed" };
    moveBooking(db, booking, viewer, "disputed", details);
    return { disputed: true };
  }

  function bookingItem(booking: BookingRecord, viewer: UserAccount): BookingListItem {
    const viewerRole = bookingRoleFor(booking, viewer.id)!;
    return {
      id: booking.id,
      isSample: booking.isSample,
      title: booking.title,
      status: booking.status,
      paymentStatus: booking.paymentStatus,
      viewerRole,
      otherPartyName: viewerRole === "artist" ? booking.clientName : booking.artistName,
      eventDate: booking.eventDate,
      eventTime: "",
      city: booking.city,
      amountPaise: viewerRole === "client" ? booking.grossAmountPaise : booking.artistSharePaise,
      // Demo mode runs no timers, so it promises no deadlines.
      paymentDueAt: null,
      completionDueAt: null,
    };
  }

  function actorFor(thread: ConversationThread, viewer: UserAccount): ProposalActor {
    const role = participantRole(thread, viewer.id);
    if (!role) throw new DomainError("forbidden", "You are not a participant in this conversation.");
    return { userId: viewer.id, role, name: viewer.displayName };
  }

  function systemMessage(thread: ConversationThread, body: string, proposalId: string | null = null): ChatMessage {
    const msg: ChatMessage = { id: id("msg"), conversationId: thread.id, senderUserId: null, senderRole: "system", senderName: "Cultgig", body, proposalId, createdAt: now() };
    thread.messages.push(msg);
    thread.updatedAt = msg.createdAt;
    return msg;
  }

  function otherParticipant(thread: ConversationThread, viewerId: string): string {
    return thread.clientUserId === viewerId ? thread.artistUserId : thread.clientUserId;
  }

  function isBlocked(db: DemoDatabase, byUserId: string, targetUserId: string): boolean {
    return db.settings.find((s) => s.userId === byUserId)?.blockedUserIds.includes(targetUserId) ?? false;
  }

  /* ---------------------------------------------------------------- */
  /* Snapshot (server-side visibility rules)                          */
  /* ---------------------------------------------------------------- */

  function buildSnapshot(db: DemoDatabase): MarketplaceSnapshot {
    const viewer = viewerFrom(db);
    const hiddenOwners = new Set(
      db.settings.filter((s) => s.profileVisibility === "hidden" || s.deactivationRequestedAt).map((s) => s.userId),
    );
    const publicArtists = db.artistProfiles
      .filter((a) => a.published && a.ownerUserId && !hiddenOwners.has(a.ownerUserId))
      .map((artist) => {
        if (viewer && viewer.id === artist.ownerUserId) {
          return { ...artist, viewerIsOwner: true, publishGate: artistPublishGate(artist, viewer) };
        }
        const {
          ownerUserId: _ownerUserId,
          publishGate: _publishGate,
          tattooHygieneConfirmedAt: _tattooHygieneConfirmedAt,
          slugChangedAt: _slugChangedAt,
          ...publicArtist
        } = artist;
        return publicArtist;
      });
    const myArtistProfile = viewer ? db.artistProfiles.find((a) => a.ownerUserId === viewer.id) ?? null : null;
    const ownedArtistView = myArtistProfile && viewer
      ? { ...myArtistProfile, viewerIsOwner: true, publishGate: artistPublishGate(myArtistProfile, viewer) }
      : null;
    const artists = ownedArtistView && !publicArtists.some((artist) => artist.id === ownedArtistView.id)
      ? [...publicArtists, ownedArtistView]
      : publicArtists;
    const publishedReviews = db.reviews
      .filter((r) => r.status !== "removed")
      .map((r) => ({ ...r, status: "published" as const }));

    if (!viewer) {
      return {
        viewer: null,
        settings: null,
        notificationPrefs: null,
        unreadNotificationCount: 0,
        artists,
        myArtistProfile: null,
        myClientProfile: null,
        gigs: db.gigs.filter((g) => g.status === "open"),
        applications: [],
        conversations: [],
        bookings: [],
        notifications: [],
        savedArtistIds: [],
        reviews: publishedReviews,
        supportTickets: [],
      };
    }

    const myGigIds = new Set(db.gigs.filter((g) => g.clientId === viewer.id).map((g) => g.id));
    const appliedGigIds = new Set(db.applications.filter((a) => a.artistUserId === viewer.id).map((a) => a.gigId));
    const viewerSettings = db.settings.find((s) => s.userId === viewer.id) ?? defaultSettings(viewer.id);
    return {
      viewer,
      settings: {
        userId: viewer.id,
        notifications: {
          emailCritical: true,
          inApp: true,
          eventReminderEmail: viewerSettings.notifications.eventReminders ?? true,
        },
        marketingEmails: viewerSettings.marketingEmails === true,
        discovery: viewer.roles.includes("client")
          ? viewerSettings.discovery ?? { city: db.clientOnboarding?.[viewer.id]?.city ?? "", categories: clientCategories(db, viewer.id) }
          : null,
      },
      notificationPrefs: { eventReminderEmail: viewerSettings.notifications.eventReminders ?? true },
      artists,
      myArtistProfile: ownedArtistView,
      myClientProfile: db.clientProfiles.find((c) => c.userId === viewer.id) ?? null,
      gigs: db.gigs.filter((g) => g.status === "open" || g.clientId === viewer.id || appliedGigIds.has(g.id)),
      applications: db.applications.filter((a) => a.artistUserId === viewer.id || myGigIds.has(a.gigId)),
      conversations: db.conversations
        .filter((c) => c.clientUserId === viewer.id || c.artistUserId === viewer.id)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      bookings: db.bookings
        .filter((b) => b.clientUserId === viewer.id || b.artistUserId === viewer.id)
        .sort((a, b) => a.eventDate.localeCompare(b.eventDate)),
      notifications: db.notifications.filter((n) => n.userId === viewer.id).slice(0, 100),
      unreadNotificationCount: db.notifications.filter((n) => n.userId === viewer.id && !n.read).length,
      savedArtistIds: db.savedArtists.filter((s) => s.userId === viewer.id).map((s) => s.artistProfileId),
      reviews: publishedReviews,
      supportTickets: db.supportTickets.filter((t) => t.userId === viewer.id).map(({ userId: _u, role: _r, message: _m, bookingId: _b, ...ticket }) => ticket),
    };
  }

  /* ---------------------------------------------------------------- */
  /* Auth                                                             */
  /* ---------------------------------------------------------------- */

  function issueCode(db: DemoDatabase, userId: string, purpose: "verify_email" | "reset_password"): string {
    const code = String(Math.floor(100000 + Math.random() * 900000));
    db.pendingCodes = db.pendingCodes.filter((c) => !(c.userId === userId && c.purpose === purpose));
    db.pendingCodes.push({ userId, purpose, code, expiresAt: new Date(clock().getTime() + 15 * 60 * 1000).toISOString() });
    return code;
  }

  function consumeCode(db: DemoDatabase, userId: string, purpose: "verify_email" | "reset_password", code: string) {
    const entry = db.pendingCodes.find((c) => c.userId === userId && c.purpose === purpose);
    if (!entry || entry.code !== code.trim()) throw new DomainError("invalid_input", "That code isn't right. Check it and try again.");
    if (entry.expiresAt < now()) throw new DomainError("expired", "That code has expired. Request a new one.");
    db.pendingCodes = db.pendingCodes.filter((c) => c !== entry);
  }

  const auth: AuthApi = {
    provider: "demo",
    async getSessionUser() {
      return viewerFrom(load());
    },
    async signUp({ email, password, displayName, role }) {
      const normalized = email.trim().toLowerCase();
      if (!EMAIL_RE.test(normalized)) throw new DomainError("invalid_input", "Enter a valid email address.");
      if (password.length < 8) throw new DomainError("invalid_input", "Use at least 8 characters for your password.");
      if (!displayName.trim()) throw new DomainError("invalid_input", "Enter your name.");
      const db = load();
      if (db.users.some((u) => u.email.toLowerCase() === normalized)) {
        throw new DomainError("duplicate", "An account with this email already exists. Sign in instead.");
      }
      const salt = id("salt");
      const user: UserAccount = {
        id: id("user"),
        email: normalized,
        displayName: clean(displayName, 80),
        phone: "",
        city: "",
        avatarUrl: "",
        emailVerified: false,
        roles: [role],
        activeRole: role,
        onboarding: { artist: "not_started", client: "not_started" },
        authProvider: "demo",
        isSample: false,
        createdAt: now(),
      };
      db.users.push(user);
      db.credentials[user.id] = { salt, hash: await sha256(`${salt}:${password}`) };
      db.settings.push(defaultSettings(user.id));
      const code = issueCode(db, user.id, "verify_email");
      audit(db, user.id, "account.created", "user", user.id);
      save(db);
      setSession(user.id);
      emit();
      return { user, demoVerificationCode: code };
    },
    async signIn(email, password) {
      const db = load();
      const user = db.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
      const cred = user ? db.credentials[user.id] : undefined;
      const generic = new DomainError("unauthenticated", "Email or password is incorrect.");
      if (!user) throw generic;
      if (!cred) {
        throw new DomainError("unauthenticated", "This is a demo account. Use the one-click demo sign-in below.");
      }
      if ((await sha256(`${cred.salt}:${password}`)) !== cred.hash) throw generic;
      setSession(user.id);
      emit();
      return user;
    },
    async signInWithGoogle() {
      throw new DomainError("not_configured", "Google sign-in isn't available in demo mode. It activates once Google OAuth is configured in Clerk.");
    },
    async completeOAuth() {
      throw new DomainError("not_configured", "Google sign-in isn't available in demo mode.");
    },
    async signOut() {
      setSession(null);
      emit();
    },
    async requestEmailVerification() {
      return mutate((db, viewer) => ({ demoCode: issueCode(db, viewer.id, "verify_email") }));
    },
    async confirmEmailVerification({ code }) {
      return mutate((db, viewer) => {
        consumeCode(db, viewer.id, "verify_email", code ?? "");
        viewer.emailVerified = true;
        audit(db, viewer.id, "account.email_verified", "user", viewer.id);
        return { ...viewer };
      });
    },
    async requestPasswordReset(email) {
      const db = load();
      const user = db.users.find((u) => u.email.toLowerCase() === email.trim().toLowerCase());
      // Same response whether or not the account exists (no account enumeration).
      if (!user || !db.credentials[user.id]) return {};
      const code = issueCode(db, user.id, "reset_password");
      save(db);
      return { demoCode: code };
    },
    async resetPassword({ email, code, password }) {
      if (password.length < 8) throw new DomainError("invalid_input", "Use at least 8 characters for your password.");
      const db = load();
      const user = db.users.find((u) => u.email.toLowerCase() === (email ?? "").trim().toLowerCase());
      if (!user) throw new DomainError("invalid_input", "That code isn't right. Check it and try again.");
      consumeCode(db, user.id, "reset_password", code ?? "");
      const salt = id("salt");
      db.credentials[user.id] = { salt, hash: await sha256(`${salt}:${password}`) };
      audit(db, user.id, "account.password_reset", "user", user.id);
      save(db);
    },
    async signInAsDemoUser(userId) {
      const db = load();
      const user = db.users.find((u) => u.id === userId && u.isSample);
      if (!user) throw new DomainError("not_found", "That demo account doesn't exist. Reset the demo data and try again.");
      setSession(user.id);
      emit();
      return user;
    },
  };

  /* ---------------------------------------------------------------- */
  /* Marketplace                                                      */
  /* ---------------------------------------------------------------- */

  const demoProfile = async (slug: string): Promise<PublicArtistProfileDto> => {
      const db = load();
      const profile = db.artistProfiles.find((candidate) => candidate.slug === slug && candidate.published);
      if (!profile) throw new DomainError("not_found", "This artist profile isn't available.");
      const reviews = db.reviews
        .filter((review) => review.artistProfileId === profile.id && review.status !== "removed")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const unavailable = new Set(profile.unavailableDates);
      const start = new Date(`${today()}T00:00:00.000Z`);
      const availability: Record<string, boolean> = {};
      for (let offset = 0; offset < PROFILE_AVAILABILITY_DAYS; offset += 1) {
        const date = new Date(start.getTime() + offset * 86_400_000);
        const day = date.getUTCDay();
        availability[date.toISOString().slice(0, 10)] = day >= 1 && day <= 5 && !unavailable.has(date.toISOString().slice(0, 10));
      }
      const card = artistToCard(profile, db.reviews);
      const portfolio = profile.portfolio.map(demoPortfolioItem);
      const reviewItems = reviews.map(demoReview);
      return {
        id: profile.id,
        slug: profile.slug,
        displayName: profile.displayName,
        tagline: profile.tagline,
        bio: profile.bio,
        primaryCategory: profile.primaryCategory,
        city: profile.city,
        state: profile.state ?? "",
        coverPublicId: profile.coverUrl,
        avatarPublicId: profile.avatarUrl,
        ratingAvg: card.ratingAvg,
        ratingCount: card.ratingCount,
        responseLabel: card.responseLabel,
        completedBookings: db.bookings.filter((booking) => booking.artistProfileId === profile.id && booking.status === "completed").length,
        languages: profile.languages,
        travel: { mode: profile.workingMode, radiusKm: profile.travelRadiusKm, cities: profile.travelCities },
        services: profile.packages.filter((pkg) => pkg.priceInr !== null).map((pkg) => ({
          id: pkg.id,
          title: pkg.title,
          fromPricePaise: (pkg.priceInr ?? 0) * 100,
          unit: pkg.duration || "per event",
          inclusions: pkg.inclusions,
        })),
        portfolio: { items: portfolio.slice(0, PROFILE_PORTFOLIO_PAGE), nextCursor: portfolio.length > PROFILE_PORTFOLIO_PAGE ? { order: PROFILE_PORTFOLIO_PAGE - 1, id: portfolio[PROFILE_PORTFOLIO_PAGE - 1].id } : null },
        reviews: { items: reviewItems.slice(0, PROFILE_REVIEW_PAGE), nextCursor: reviewItems.length > PROFILE_REVIEW_PAGE ? { createdAt: reviewItems[PROFILE_REVIEW_PAGE - 1].createdAt, id: reviewItems[PROFILE_REVIEW_PAGE - 1].id } : null },
        availability,
      };
  };

  const demoMorePortfolio = async (slug: string, cursor: PortfolioCursor) => {
      const profile = load().artistProfiles.find((candidate) => candidate.slug === slug && candidate.published);
      if (!profile) throw new DomainError("not_found", "This artist profile isn't available.");
      const all = profile.portfolio.map(demoPortfolioItem);
      const from = all.findIndex((item) => item.id === cursor.id) + 1;
      const items = all.slice(from, from + PROFILE_PORTFOLIO_PAGE);
      return { items, nextCursor: from + items.length < all.length ? { order: from + items.length - 1, id: items[items.length - 1].id } : null };
  };

  const demoMoreReviews = async (slug: string, cursor: ReviewCursor) => {
      const db = load();
      const profile = db.artistProfiles.find((candidate) => candidate.slug === slug && candidate.published);
      if (!profile) throw new DomainError("not_found", "This artist profile isn't available.");
      const all = db.reviews
        .filter((review) => review.artistProfileId === profile.id && review.status !== "removed")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(demoReview);
      const from = all.findIndex((item) => item.id === cursor.id) + 1;
      const items = all.slice(from, from + PROFILE_REVIEW_PAGE);
      return { items, nextCursor: from + items.length < all.length ? { createdAt: items[items.length - 1].createdAt, id: items[items.length - 1].id } : null };
  };

  const demoArtistInquiries = async (): Promise<ArtistInquiry[]> => {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Please sign in to continue.");
      const currentTime = clock().valueOf();
      return db.conversations.flatMap((thread): ArtistInquiry[] => {
        if (thread.artistUserId !== viewer.id || !thread.inquiry
          || (thread.inquiryStatus !== undefined && thread.inquiryStatus !== "open")) return [];
        const expiryMs = Date.parse(thread.createdAt) + INQUIRY_EXPIRY_DAYS * 24 * 60 * 60 * 1000;
        if (!Number.isFinite(expiryMs) || expiryMs <= currentTime) return [];
        const firstClientMessage = thread.messages.find((item) => item.senderRole === "client");
        return [{
          id: thread.id,
          conversationId: thread.id,
          clientDisplayName: thread.clientName,
          eventTitle: thread.inquiry.eventTitle,
          eventType: thread.inquiry.eventType,
          eventDate: thread.inquiry.eventDate,
          eventTime: thread.inquiry.eventTime,
          city: thread.inquiry.city,
          venue: thread.inquiry.venue,
          duration: thread.inquiry.duration,
          requirements: thread.inquiry.requirements,
          budgetPaise: thread.inquiry.estimatedBudgetInr === null ? null : Math.round(thread.inquiry.estimatedBudgetInr * 100),
          message: firstClientMessage?.body ?? "",
          createdAt: thread.createdAt,
          expiresAt: new Date(expiryMs).toISOString(),
        }];
      });
    };

  const demoClientInquiries = async (): Promise<ClientInquiry[]> => {
    const db = load();
    const viewer = viewerFrom(db);
    if (!viewer) throw new DomainError("unauthenticated", "Please sign in to continue.");
    const snapshot = buildSnapshot(db);
    const currentTime = clock().valueOf();
    return db.conversations.flatMap((thread): ClientInquiry[] => {
      if (thread.clientUserId !== viewer.id || !thread.inquiry) return [];
      const artist = snapshot.artists.find((candidate) => candidate.id === thread.artistProfileId);
      if (!artist) return [];
      const expiryMs = Date.parse(thread.createdAt) + INQUIRY_EXPIRY_DAYS * 24 * 60 * 60 * 1000;
      const status = thread.inquiryStatus ?? "open";
      return [{
        id: thread.id,
        conversationId: thread.id,
        status: status === "open" && expiryMs <= currentTime ? "expired" : status,
        eventTitle: thread.inquiry.eventTitle,
        eventDate: thread.inquiry.eventDate,
        city: thread.inquiry.city,
        createdAt: thread.createdAt,
        expiresAt: new Date(expiryMs).toISOString(),
        artist: artistToCard(artist, snapshot.reviews),
      }];
    });
  };

  const market: MarketplaceApi = {
    provider: "demo",

    async snapshot() {
      return buildSnapshot(load());
    },

    async getMyArtistProfile() {
      const profile = buildSnapshot(load()).myArtistProfile;
      if (!profile) throw new DomainError("not_found", "Create your artist profile first.");
      return profile;
    },

    subscribe(listener) {
      listeners.add(listener);
      const offExternal = store.subscribeExternal(DEMO_DB_KEY, listener);
      return () => {
        listeners.delete(listener);
        offExternal();
      };
    },

    async resetDemoData() {
      const keepSession = sessionUserId();
      const seeded = createDemoSeed(clock());
      save(seeded);
      if (keepSession && !seeded.users.some((u) => u.id === keepSession)) setSession(null);
      emit();
    },

    /* Account ------------------------------------------------------ */

    async updateAccount(patch) {
      mutate((db, viewer) => {
        if (patch.displayName !== undefined) {
          if (!patch.displayName.trim()) throw new DomainError("invalid_input", "Your name can't be empty.");
          viewer.displayName = clean(patch.displayName, 80);
        }
        if (patch.city !== undefined) viewer.city = clean(patch.city, 60);
        if (patch.avatarUrl !== undefined) viewer.avatarUrl = patch.avatarUrl;
        audit(db, viewer.id, "account.updated", "user", viewer.id);
      });
    },

    async me() {
      const viewer = viewerFrom(load());
      if (!viewer) throw new DomainError("unauthenticated", "Please sign in to continue.");
      return { roles: viewer.roles, onboarding: viewer.onboarding };
    },

    async setContactPhone(phone) {
      mutate((_db, viewer) => {
        viewer.contactPhone = normaliseContactPhone(phone);
      });
    },

    async exportMyData() {
      const db = load();
      const viewer = requireViewer(db);
      const profile = db.artistProfiles.find((a) => a.ownerUserId === viewer.id) ?? null;
      return {
        exportedAt: now(),
        demo: true,
        account: viewer,
        artistProfile: profile,
        gigs: db.gigs.filter((g) => g.clientId === viewer.id),
        applications: db.applications.filter((a) => a.artistUserId === viewer.id),
        bookings: db.bookings
          .filter((b) => b.clientUserId === viewer.id || b.artistUserId === viewer.id)
          .map((b) => ({ id: b.id, title: b.title, status: b.status, eventDate: b.eventDate, city: b.city })),
        messagesSent: db.conversations.flatMap((c) => c.messages.filter((m) => m.senderUserId === viewer.id)),
        reviewsWritten: db.reviews.filter((r) => r.reviewerUserId === viewer.id),
      };
    },

    async acceptTerms() {
      const viewer = requireViewer(load());
      mutate((current) => {
        const account = current.users.find((user) => user.id === viewer.id);
        if (account) {
          account.legalConsents = {
            termsVersion: LEGAL_VERSIONS.terms,
            privacyVersion: LEGAL_VERSIONS.privacy,
            artistAgreementVersion: LEGAL_VERSIONS.artistAgreement,
            clientAgreementVersion: LEGAL_VERSIONS.clientAgreement,
            adultConfirmed: true,
          };
        }
      });
    },

    async deleteAccount() {
      const db = load();
      const viewer = requireViewer(db);
      if (db.bookings.some((b) => (b.clientUserId === viewer.id || b.artistUserId === viewer.id)
        && ["awaiting_payment", "confirmed", "in_progress", "completion_pending"].includes(b.status))) {
        throw new DomainError("conflict", "Resolve active bookings and unpaid payouts before deleting your account.");
      }
      mutate((current) => {
        current.users = current.users.filter((u) => u.id !== viewer.id);
        for (const profile of current.artistProfiles) {
          if (profile.ownerUserId === viewer.id) profile.published = false;
        }
      });
      setSession(null);
      emit();
    },

    async getArtistDashboard() {
      return demoDashboard(buildSnapshot(load()), clock());
    },

    async getClientDashboard(): Promise<ClientDashboard> {
      const db = load();
      const snapshot = buildSnapshot(db);
      const viewer = snapshot.viewer;
      if (!viewer) throw new DomainError("unauthenticated", "Please sign in to continue.");

      const todayDate = istDateOnly(clock());
      const ownGigs = snapshot.gigs.filter((gig) => gig.clientId === viewer.id);
      const ownBookings = snapshot.bookings.filter((booking) => booking.clientUserId === viewer.id);
      const ownConversations = snapshot.conversations.filter((conversation) => conversation.clientUserId === viewer.id);
      const ownApplications = snapshot.applications.filter((application) =>
        ownGigs.some((gig) => gig.id === application.gigId) && application.status === "submitted");
      const ownReviews = snapshot.reviews.filter((review) => review.reviewerUserId === viewer.id);
      const reviewedBookingIds = new Set(ownReviews.map((review) => review.bookingId));
      const actions: ClientNextAction[] = [];

      for (const conversation of ownConversations) {
        const proposal = conversation.proposals.find((item) => item.status === "pending" && item.proposedByRole === "artist");
        if (proposal) {
          actions.push({
            id: `offer:${proposal.id}`,
            kind: "offer",
            title: `${conversation.artistName} sent you an offer`,
            detail: `${formatPaise(proposal.amountPaise)} for ${conversation.subject}.`,
            actionLabel: "Review offer",
            path: conversation.bookingId ? `/bookings/${conversation.bookingId}` : `/messages/${conversation.id}`,
            dueAt: proposal.validUntil ? `${proposal.validUntil}T23:59:59.000Z` : null,
          });
        }
      }
      for (const booking of ownBookings) {
        if (booking.status === "awaiting_payment") actions.push({
          id: `payment:${booking.id}`, kind: "payment", title: `Payment due for ${booking.title}`,
          detail: "Complete payment to confirm this booking.", actionLabel: "Pay now", path: `/bookings/${booking.id}`, dueAt: null,
        });
        if (booking.status === "confirmed" && (booking.eventDate === todayDate || booking.eventDate === addCalendarDays(todayDate, 1))) actions.push({
          id: `event:${booking.id}`, kind: "event", title: `${booking.title} is ${booking.eventDate === todayDate ? "today" : "tomorrow"}`,
          detail: `With ${booking.artistName} in ${booking.city}.`, actionLabel: "View event", path: `/bookings/${booking.id}`, dueAt: `${booking.eventDate}T00:00:00.000Z`,
        });
        if (booking.status === "completion_pending") actions.push({
          id: `completion:${booking.id}`, kind: "completion", title: `Confirm ${booking.title} is complete`,
          detail: `${booking.artistName} marked the work complete.`, actionLabel: "Confirm completion", path: `/bookings/${booking.id}`, dueAt: null,
        });
        if (booking.status === "completed" && !reviewedBookingIds.has(booking.id)) actions.push({
          id: `review:${booking.id}`, kind: "review", title: `Review ${booking.artistName}`,
          detail: `Share how ${booking.title} went.`, actionLabel: "Write a review", path: `/bookings/${booking.id}#booking-review`, dueAt: null,
        });
      }
      for (const gig of ownGigs.filter((item) => item.status === "draft").slice(0, 3)) actions.push({
        id: `draft:${gig.id}`, kind: "draft", title: `Finish “${gig.title || "your gig"}”`,
        detail: "Complete the details to publish your draft.", actionLabel: "Finish draft", path: `/client/gigs/${gig.id}/edit`, dueAt: null,
      });
      const unreadMessages = ownConversations.reduce((total, conversation) =>
        total + (conversation.unreadCountByUser?.[viewer.id] ?? 0), 0);
      if (unreadMessages) actions.push({
        id: "messages", kind: "messages", title: `${unreadMessages} unread ${unreadMessages === 1 ? "message" : "messages"}`,
        detail: "Reply to artists and keep your plans moving.", actionLabel: "Open messages", path: "/messages", dueAt: null,
      });

      const upcomingBookings = ownBookings
        .filter((booking) => booking.status === "confirmed" && booking.eventDate >= todayDate)
        .sort((left, right) => left.eventDate.localeCompare(right.eventDate))
        .slice(0, 3);
      const activeStatuses = ["awaiting_payment", "confirmed", "in_progress", "completion_pending", "disputed"];
      const negotiationStatuses = ["inquiry", "proposal_received", "negotiating", "offer_accepted"];
      const paidBookings = ownBookings.filter((booking) => booking.paymentStatus === "paid");
      const currentMonth = todayDate.slice(0, 7);
      const bookedArtistIds = new Set(ownBookings.map((booking) => booking.artistUserId));
      const categories = clientCategories(db, viewer.id);
      const city = db.clientOnboarding?.[viewer.id]?.city ?? viewer.city;
      const recommended = snapshot.artists
        .filter((artist) => artist.published && !bookedArtistIds.has(artist.ownerUserId ?? "")
          && (!city || artist.city === city)
          && (!categories.length || categories.includes(artist.primaryCategory)))
        .slice(0, 4)
        .map((artist) => artistToCard(artist, snapshot.reviews));
      const applicantEvents = ownApplications.map((application) => {
        const gig = ownGigs.find((item) => item.id === application.gigId);
        const artist = snapshot.artists.find((item) => item.id === application.artistProfileId);
        return {
          id: `applicant:${application.id}`,
          kind: "applicant" as const,
          title: `${artist?.displayName ?? "An artist"} applied to your gig`,
          detail: gig?.title ?? "Your gig",
          createdAt: application.createdAt,
          path: `/client/gigs/${application.gigId}`,
        };
      });
      const offerEvents = ownConversations.flatMap((conversation) => conversation.proposals
        .filter((proposal) => proposal.proposedByRole === "artist")
        .map((proposal) => ({
          id: `offer:${proposal.id}`,
          kind: "offer" as const,
          title: `${conversation.artistName} sent you an offer`,
          detail: `${formatPaise(proposal.amountPaise)} for ${conversation.subject}`,
          createdAt: proposal.createdAt,
          path: conversation.bookingId ? `/bookings/${conversation.bookingId}` : `/messages/${conversation.id}`,
        })));
      const paymentEvents = paidBookings.map((booking) => ({
        id: `payment:${booking.id}`,
        kind: "payment" as const,
        title: "Payment confirmed",
        detail: `${booking.title} with ${booking.artistName}`,
        createdAt: booking.paidAt ?? booking.updatedAt,
        path: `/bookings/${booking.id}`,
      }));
      const reviewEvents = ownReviews.map((review) => ({
        id: `review:${review.id}`,
        kind: "review" as const,
        title: `You reviewed ${snapshot.artists.find((artist) => artist.id === review.artistProfileId)?.displayName ?? "an artist"}`,
        detail: `You left a ${review.ratings.overall}-star review.`,
        createdAt: review.createdAt,
        path: "/client/reviews",
      }));
      const checklist = [
        { id: "onboarding", label: "Complete your hiring profile", done: viewer.onboarding.client === "complete", path: "/onboarding/client" },
        { id: "first-step", label: "Post your first gig or browse artists", done: ownGigs.length > 0 || snapshot.savedArtistIds.length > 0, path: "/explore" },
        { id: "shortlist", label: "Shortlist 3 artists", done: snapshot.savedArtistIds.length >= 3, path: "/client/saved" },
        { id: "offer", label: "Accept an offer", done: ownBookings.some((booking) => !negotiationStatuses.includes(booking.status)), path: "/messages" },
      ];

      return {
        nextActions: orderClientNextActions(actions),
        upcoming: upcomingBookings.map((booking) => ({
          bookingId: booking.id, title: booking.title, artistName: booking.artistName, city: booking.city,
          eventDate: booking.eventDate, amountPaise: booking.grossAmountPaise,
        })),
        counts: {
          openGigs: ownGigs.filter((gig) => gig.status === "open").length,
          newApplicants: ownApplications.length,
          liveNegotiations: ownBookings.filter((booking) => negotiationStatuses.includes(booking.status)).length,
          activeBookings: ownBookings.filter((booking) => activeStatuses.includes(booking.status)).length,
        },
        spend: {
          thisMonthPaise: paidBookings.filter((booking) => booking.paidAt?.slice(0, 7) === currentMonth)
            .reduce((sum, booking) => sum + booking.grossAmountPaise, 0),
          lifetimePaise: paidBookings.reduce((sum, booking) => sum + booking.grossAmountPaise, 0),
          heldUpcomingPaise: upcomingBookings.filter((booking) => booking.paymentStatus === "paid")
            .reduce((sum, booking) => sum + booking.grossAmountPaise, 0),
        },
        recommended,
        recentActivity: [...applicantEvents, ...offerEvents, ...paymentEvents, ...reviewEvents]
          .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
          .slice(0, 5),
        checklist: checklist.every((item) => item.done) ? null : checklist,
        newClient: !checklist.every((item) => item.done),
      };
    },

    async setActiveRole(role) {
      mutate((_db, viewer) => {
        if (!viewer.roles.includes(role)) throw new DomainError("forbidden", "You haven't enabled that role.");
        viewer.activeRole = role;
      });
    },

    async addRole(role) {
      mutate((_db, viewer) => {
        if (!viewer.roles.includes(role)) {
          viewer.roles = [...viewer.roles, role];
          viewer.onboarding = { ...viewer.onboarding, [role]: "not_started" };
        }
        viewer.activeRole = role;
      });
    },

    async updateSettings(patch) {
      return mutate((db, viewer) => {
        const bad = (message: string): never => { throw new DomainError("invalid_input", message); };
        const raw = patch as Record<string, unknown>;
        // Same strictness as the server: anything outside these keys is refused, never ignored.
        if (Object.keys(raw).some((key) => !["notifications", "marketingEmails", "discovery"].includes(key))) bad("Those settings can't be changed.");
        const idx = db.settings.findIndex((s) => s.userId === viewer.id);
        const current = idx >= 0 ? db.settings[idx]! : defaultSettings(viewer.id);
        const next = { ...current, notifications: { ...current.notifications }, userId: viewer.id };
        if (patch.notifications !== undefined) {
          const prefs = patch.notifications as Record<string, unknown>;
          for (const [key, value] of Object.entries(prefs)) {
            if (!["emailCritical", "inApp", "eventReminderEmail"].includes(key) || typeof value !== "boolean") bad("Those notification settings can't be changed.");
            if (key === "eventReminderEmail") next.notifications.eventReminders = value as boolean;
          }
        }
        if (patch.marketingEmails !== undefined) {
          if (typeof patch.marketingEmails !== "boolean") bad("Choose on or off.");
          next.marketingEmails = patch.marketingEmails;
        }
        if (patch.discovery !== undefined) {
          if (!viewer.roles.includes("client")) throw new DomainError("forbidden", "Discovery defaults are for client accounts.");
          const d = patch.discovery;
          const cats = d.categories;
          if (!Array.isArray(cats) || cats.length > 3 || new Set(cats).size !== cats.length || cats.some((c) => !(ONBOARDING_CATEGORIES as readonly string[]).includes(c))) bad("Choose up to 3 categories from the list.");
          let city = d.city;
          if (city === CITY_OTHER) {
            if (!validOtherCity(d.cityOther)) bad("Enter your city using 2 to 40 letters.");
            if (!(CLIENT_STATES as readonly string[]).includes(d.state ?? "")) bad("Choose your state.");
            city = d.cityOther!.trim();
          } else if (!stateForCity(city)) bad("Choose your city.");
          next.discovery = { city, categories: [...cats] };
          const onboarding = db.clientOnboarding?.[viewer.id];
          if (onboarding) {
            onboarding.city = city;
            onboarding.state = d.city === CITY_OTHER ? d.state! : stateForCity(city)!;
            onboarding.quickAnswers = { ...onboarding.quickAnswers, c2: [...cats] };
          }
        }
        if (idx >= 0) db.settings[idx] = next;
        else db.settings.push(next);
        return db.settings.find((s) => s.userId === viewer.id)! && {
          userId: viewer.id,
          notifications: { emailCritical: true, inApp: true, eventReminderEmail: next.notifications.eventReminders ?? true },
          marketingEmails: next.marketingEmails === true,
          discovery: viewer.roles.includes("client") ? next.discovery ?? { city: db.clientOnboarding?.[viewer.id]?.city ?? "", categories: clientCategories(db, viewer.id) } : null,
        };
      });
    },

    async updateNotificationPrefs(patch) {
      mutate((db, viewer) => {
        const idx = db.settings.findIndex((setting) => setting.userId === viewer.id);
        const current = idx >= 0 ? db.settings[idx] : defaultSettings(viewer.id);
        const next = {
          ...current,
          notifications: { ...current.notifications, eventReminders: patch.eventReminderEmail },
        };
        if (idx >= 0) db.settings[idx] = next;
        else db.settings.push(next);
      });
    },

    async requestDeactivation() {
      return mutate((db, viewer) => {
        const blocking = ["awaiting_payment", "confirmed", "in_progress", "completion_pending", "disputed"];
        const mine = db.bookings.filter((b) => (b.clientUserId === viewer.id || b.artistUserId === viewer.id) && blocking.includes(b.status));
        if (mine.length) {
          const list = mine.slice(0, 5).map((b) => `booking #${b.id.slice(-6).toUpperCase()} on ${b.eventDate} is ${b.status.replace(/_/g, " ")}`).join("; ");
          throw new DomainError("conflict", `You can't deactivate yet: ${list}. Finish or resolve these first.`);
        }
        for (const gig of db.gigs.filter((g) => g.clientId === viewer.id && ["draft", "open", "paused"].includes(g.status))) {
          gig.status = "closed";
          for (const application of db.applications.filter((a) => a.gigId === gig.id && ["submitted", "shortlisted", "in_negotiation"].includes(a.status))) {
            application.status = "declined";
            notify(db, application.artistUserId, "system", "A gig you applied to was closed", `"${gig.title}" is no longer open because the client closed their account.`, "/artist/applications");
          }
        }
        for (const thread of db.conversations.filter((c) => c.clientUserId === viewer.id)) {
          thread.proposals = thread.proposals.map((p) => (p.status === "pending" && p.proposedByUserId === viewer.id ? { ...p, status: "withdrawn" as const, respondedAt: now() } : p));
        }
        const idx = db.settings.findIndex((s) => s.userId === viewer.id);
        if (idx >= 0) db.settings[idx]!.deactivationRequestedAt = now();
        else db.settings.push({ ...defaultSettings(viewer.id), deactivationRequestedAt: now() });
        notify(db, viewer.id, "system", "Your account is deactivated", "Your booking and payment records are kept. Contact support to come back.", "/support");
        audit(db, viewer.id, "account.deactivated", "user", viewer.id);
        return { deactivated: true as const };
      });
    },

    /* Onboarding --------------------------------------------------- */

    async saveArtistOnboarding(input, complete) {
      mutate((db, viewer) => {
        const { personal, identity, services, portfolio, availability } = input;
        if (complete) {
          if (!identity.displayName.trim()) throw new DomainError("invalid_input", "Add your artist or team name.");
          if (identity.bio.trim().length < 40) throw new DomainError("invalid_input", "Write a bio of at least 40 characters.");
          if (!personal.city.trim()) throw new DomainError("invalid_input", "Add your city.");
          if (services.length === 0) throw new DomainError("invalid_input", "Add at least one service.");
        }
        viewer.displayName = clean(personal.displayName || viewer.displayName, 80);
        viewer.phone = clean(personal.phone, 20);
        viewer.city = clean(personal.city, 60);
        if (personal.avatarUrl) viewer.avatarUrl = personal.avatarUrl;
        ensureRole(viewer, "artist");
        viewer.activeRole = "artist";
        viewer.onboarding = { ...viewer.onboarding, artist: complete ? "complete" : "draft" };

        const priced = services.map((s) => s.priceInr).filter((p): p is number => typeof p === "number" && p > 0);
        const existing = db.artistProfiles.find((p) => p.ownerUserId === viewer.id);
        const fields = {
          displayName: clean(identity.displayName || viewer.displayName, 80),
          tagline: clean(identity.tagline, 140),
          primaryCategory: identity.primaryCategory,
          secondaryCategories: identity.secondaryCategories.filter((c) => c !== identity.primaryCategory).slice(0, 4),
          artistFormat: identity.artistFormat,
          experienceYears: Math.max(0, Math.min(60, Math.round(identity.experienceYears))),
          languages: identity.languages.map((l) => clean(l, 30)).filter(Boolean),
          bio: clean(identity.bio, 2000),
          city: viewer.city,
          packages: services,
          portfolio,
          pricingMode: priced.length ? services[0].pricingMode : ("quote_required" as const),
          startingPriceInr: priced.length ? Math.min(...priced) : null,
          priceMaxInr: priced.length > 1 ? Math.max(...priced) : null,
          unavailableDates: [...new Set(availability.unavailableDates)].sort(),
          travelRadiusKm: Math.max(0, Math.round(availability.travelRadiusKm)),
          travelCities: availability.travelCities.map((c) => clean(c, 40)).filter(Boolean),
          workingMode: availability.workingMode,
          equipmentNotes: clean(availability.equipmentNotes, 600),
          avatarUrl: viewer.avatarUrl,
          avatarAlt: `${identity.displayName || viewer.displayName}, profile photo`,
          coverUrl: portfolio.find((p) => p.type === "image")?.mediaUrl ?? viewer.avatarUrl,
          coverAlt: portfolio.find((p) => p.type === "image")?.title ?? "",
          published: complete,
          updatedAt: now(),
        };
        if (existing) {
          Object.assign(existing, fields);
        } else {
          const profileId = id("artist");
          db.artistProfiles.push({
            ...fields,
            id: profileId,
            ownerUserId: viewer.id,
            slug: `${slugify(fields.displayName)}-${profileId.slice(-4)}`,
            isSample: false,
            createdAt: now(),
          });
        }
        audit(db, viewer.id, complete ? "artist.onboarding_completed" : "artist.onboarding_draft_saved", "artistProfile", viewer.id);
      });
    },

    async getOnboarding() {
      const current = buildSnapshot(load());
      const viewer = current.viewer;
      if (!viewer) throw new DomainError("unauthenticated", "Please sign in to continue.");
      if (!viewer.roles.includes("artist")) throw new DomainError("forbidden", "Choose the artist role before continuing.");
      if (demoOnboarding) return structuredClone(demoOnboarding);
      const profile = current.myArtistProfile;
      return {
        step: viewer.onboarding.artist === "complete" ? 8 : 2,
        completedSteps: viewer.onboarding.artist === "complete" ? [1, 2, 3, 4, 5, 6, 7, 8] : [1],
        profile: {
          displayName: profile?.displayName ?? viewer.displayName,
          primaryCategory: profile?.primaryCategory ?? "",
          city: profile?.city ?? viewer.city,
          state: "",
          quickAnswers: {},
          avatar: { publicId: "", url: profile?.avatarUrl ?? "" },
          cover: { publicId: "", url: profile?.coverUrl ?? "" },
          tagline: profile?.tagline ?? "",
          bio: profile?.bio ?? "",
          languages: profile?.languages ?? [],
          experienceYears: profile?.experienceYears ?? 0,
          socials: { instagram: "", youtube: "", website: "" },
        },
        services: (profile?.packages ?? []).map((pkg) => ({
          id: pkg.id,
          title: pkg.title,
          category: pkg.category,
          description: pkg.description,
          basePricePaise: (pkg.priceInr ?? 0) * 100,
          unit: "per_event" as const,
          inclusions: pkg.inclusions,
          addOns: [],
          travelFeePaise: 0,
          isActive: true,
        })),
        availability: {
          weekly: Array.from({ length: 7 }, (_, day) => ({ day, available: day < 5 })),
          leadTimeDays: 0,
          maxBookingsPerDay: 1,
        },
        consents: {
          termsAccepted: viewer.onboarding.artist === "complete",
          privacyAccepted: viewer.onboarding.artist === "complete",
          artistAgreementAccepted: viewer.onboarding.artist === "complete",
          adultConfirmed: viewer.onboarding.artist === "complete",
        },
        completedAt: viewer.onboarding.artist === "complete" ? now() : null,
        missing: [],
      };
    },

    async saveOnboardingStep(step, data) {
      const current = demoOnboarding ?? await market.getOnboarding();
      const next = structuredClone(current);
      if (step === 2) {
        next.profile.displayName = typeof data.displayName === "string" ? data.displayName : next.profile.displayName;
        next.profile.primaryCategory = typeof data.primaryCategory === "string" ? data.primaryCategory : next.profile.primaryCategory;
        next.profile.city = typeof data.city === "string" ? data.city : next.profile.city;
        next.profile.state = typeof data.state === "string" ? data.state : next.profile.state;
        if (current.profile.primaryCategory && current.profile.primaryCategory !== next.profile.primaryCategory) {
          next.profile.quickAnswers = {};
        }
      } else if (step === 3) {
        next.profile.quickAnswers = data;
      } else if (step === 4) {
        if (isRecord(data.avatar)) {
          next.profile.avatar = {
            publicId: typeof data.avatar.publicId === "string" ? data.avatar.publicId : "",
            url: typeof data.avatar.url === "string" ? data.avatar.url : "",
            bytes: typeof data.avatar.bytes === "number" ? data.avatar.bytes : 0,
          };
        }
        if (isRecord(data.cover)) {
          next.profile.cover = {
            publicId: typeof data.cover.publicId === "string" ? data.cover.publicId : "",
            url: typeof data.cover.url === "string" ? data.cover.url : "",
            bytes: typeof data.cover.bytes === "number" ? data.cover.bytes : 0,
          };
        }
      } else if (step === 5) {
        next.profile.tagline = typeof data.tagline === "string" ? data.tagline : next.profile.tagline;
        next.profile.bio = typeof data.bio === "string" ? data.bio : next.profile.bio;
        next.profile.languages = Array.isArray(data.languages) ? data.languages.filter((item): item is string => typeof item === "string") : next.profile.languages;
        next.profile.experienceYears = typeof data.experienceYears === "number" ? data.experienceYears : next.profile.experienceYears;
        if (isRecord(data.socials)) {
          next.profile.socials = {
            instagram: typeof data.socials.instagram === "string" ? data.socials.instagram : "",
            youtube: typeof data.socials.youtube === "string" ? data.socials.youtube : "",
            website: typeof data.socials.website === "string" ? data.socials.website : "",
          };
        }
      } else if (step === 6 && Array.isArray(data.services)) {
        next.services = demoOnboardingServices(data.services);
      } else if (step === 7 && Array.isArray(data.weekly)) {
        next.availability = {
          weekly: data.weekly.filter(isRecord).map((day) => ({
            day: typeof day.day === "number" ? day.day : 0,
            available: day.available === true,
          })),
          leadTimeDays: typeof data.leadTimeDays === "number" ? data.leadTimeDays : next.availability.leadTimeDays,
          maxBookingsPerDay: typeof data.maxBookingsPerDay === "number" ? data.maxBookingsPerDay : next.availability.maxBookingsPerDay,
        };
      } else if (step === 8) {
        next.consents = {
          termsAccepted: true,
          privacyAccepted: true,
          artistAgreementAccepted: true,
          adultConfirmed: true,
        };
      }
      next.step = Math.max(2, Math.min(8, step + 1));
      next.completedSteps = Array.from({ length: step }, (_, index) => index + 1);
      demoOnboarding = next;
      emit();
      return structuredClone(next);
    },

    async completeOnboarding() {
      const current = await market.getOnboarding();
      if (current.completedSteps.length < 8) throw new DomainError("invalid_input", `Complete step ${current.completedSteps.length + 1} first.`);
      const gate = mutate((db, viewer) => {
        ensureRole(viewer, "artist");
        viewer.activeRole = "artist";
        const existing = db.artistProfiles.find((p) => p.ownerUserId === viewer.id);
        const profile = existing ?? draftProfileFrom(current, viewer);
        if (!existing) db.artistProfiles.push(profile);
        viewer.onboarding = { ...viewer.onboarding, artist: "complete" };
        // As on the server: setup completes either way, and goes live only if nothing is missing.
        const result = artistPublishGate(profile, viewer);
        if (result.canPublish) profile.published = true;
        return result;
      });
      demoOnboarding = { ...current, completedAt: now(), missing: gate.missing };
      return { completed: true, published: gate.canPublish, missing: gate.missing };
    },

    async publishProfile() {
      return mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        const gate = artistPublishGate(profile, viewer);
        if (!gate.canPublish) {
          throw new DomainError("invalid_input", `Your profile is missing: ${gate.missing.map((item) => item.item).join(", ")}.`);
        }
        profile.published = true;
        profile.updatedAt = now();
        return { published: true as const, missing: [] as [] };
      });
    },

    async unpublishProfile() {
      mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        profile.published = false;
        profile.updatedAt = now();
      });
      return { published: false };
    },

    async checkSlug(slug: string): Promise<SlugAvailability> {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Sign in to continue.");
      if (!viewer.roles.includes("artist")) throw new DomainError("forbidden", "Choose the artist role first.");
      const current = db.artistProfiles.find((profile) => profile.ownerUserId === viewer.id);
      const normalized = slug.trim().toLowerCase();
      const valid = isValidArtistSlug(normalized);
      const usedByOther = db.artistProfiles.some((profile) => profile.slug === normalized && profile.ownerUserId !== viewer.id);
      const available = valid && !usedByOther;
      const city = slugifyArtistName(current?.city ?? "").slice(0, 20);
      const suggestions = available ? [] : [
        city ? `${normalized.slice(0, Math.max(3, 39 - city.length))}-${city}` : "",
        ...[2, 3, 4].map((number) => `${normalized.slice(0, 38)}-${number}`),
      ].filter((candidate, index, list) => isValidArtistSlug(candidate)
        && !db.artistProfiles.some((profile) => profile.slug === candidate)
        && list.indexOf(candidate) === index).slice(0, 3);
      return {
        slug: normalized,
        available,
        suggestions,
        ...(current?.slug === normalized ? { current: true } : {}),
      };
    },

    /** Demo mode only: filters the in-memory directory and pages it by offset. The server uses keyset cursors. */
    async searchArtists(input) {
      const snapshot = buildSnapshot(load());
      const sortMap: Record<string, ArtistSort> = { best: "relevance", rating: "rating", price_low: "price_asc", price_high: "price_desc", newest: "recommended" };
      const priced = filterArtists(snapshot.artists, snapshot.reviews, {
        ...defaultArtistFilters,
        q: input.q ?? "",
        category: input.category ?? "",
        city: input.city ?? "",
        maxPrice: input.maxPricePaise === undefined ? null : Math.floor(input.maxPricePaise / 100),
        availableOn: input.availableOn ?? "",
        minRating: input.minRating ?? 0,
        sort: sortMap[input.sort ?? "best"] ?? "relevance",
      });
      // Price bands overlap the artist's range, like the server's denormalised min/max.
      const matches = priced.filter((artist) => {
        if (input.minPricePaise === undefined) return true;
        const top = artist.priceMaxInr ?? artist.startingPriceInr;
        return top !== null && top * 100 >= input.minPricePaise;
      });
      const limit = Math.min(input.limit ?? ARTIST_SEARCH_MAX_LIMIT, ARTIST_SEARCH_MAX_LIMIT);
      const offset = input.cursor ? Math.max(0, Number.parseInt(input.cursor, 10) || 0) : 0;
      const page = matches.slice(offset, offset + limit);
      return {
        items: page.map((artist) => ({
          ...artistToCard(artist, snapshot.reviews),
          ...(input.availableOn ? { isAvailableOnRequestedDate: true } : {}),
        })),
        nextCursor: offset + limit < matches.length ? String(offset + limit) : null,
        totalIsApproximate: true as const,
        ...(input.cursor ? {} : { approximateCount: Math.min(matches.length, ARTIST_SEARCH_COUNT_CAP) }),
      };
    },

    async getSearchFacets(filters): Promise<SearchFacets> {
      const artists = buildSnapshot(load()).artists.filter((artist) => artist.published);
      const tally = <T extends string>(values: T[]) => [...values.reduce((map, value) => map.set(value, (map.get(value) ?? 0) + 1), new Map<T, number>())];
      const scoped = artists.filter((artist) =>
        (!filters?.category || artist.primaryCategory === filters.category || artist.secondaryCategories.includes(filters.category))
        && (!filters?.city || artist.city.toLowerCase() === filters.city.toLowerCase() || artist.travelCities.includes(filters.city)),
      );
      const prices = scoped.flatMap((artist) => (artist.startingPriceInr === null ? [] : [artist.startingPriceInr * 100])).sort((a, b) => a - b);
      return {
        categories: tally(artists.map((artist) => artist.primaryCategory)).map(([slug, count]) => ({ slug, count })),
        cities: tally(artists.map((artist) => artist.city)).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([city, count]) => ({ city, count })),
        priceRange: prices.length ? { minPaise: prices[0]!, maxPaise: prices.at(-1)!, p25Paise: prices[Math.floor((prices.length - 1) * 0.25)]! } : null,
        priceRangeScope: {
          ...(filters?.category ? { category: filters.category } : {}),
          ...(filters?.city ? { city: filters.city } : {}),
        },
      };
    },

    async getPublicArtist(slug, cursor) {
      const db = load();
      const viewer = viewerFrom(db);
      const profile = db.artistProfiles.find((candidate) => candidate.slug === slug);
      const viewerIsOwner = Boolean(profile && viewer?.id === profile.ownerUserId);
      if (!profile || (!profile.published && !viewerIsOwner)) {
        throw new DomainError("not_found", "This artist profile isn't available.");
      }
      const { ownerUserId: _ownerUserId, isSample: _isSample, published: _published, publishGate: _publishGate, tattooHygieneConfirmedAt: _tattooConfirmed, slugChangedAt: _slugChangedAt, ...publicProfile } = profile;
      const artistReviews = db.reviews
        .filter((review) => review.artistProfileId === profile.id && review.status !== "removed")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const ratingAvg = artistReviews.length
        ? Math.round((artistReviews.reduce((sum, review) => sum + review.ratings.overall, 0) / artistReviews.length) * 10) / 10
        : 0;
      const todayDate = new Date(`${today()}T00:00:00.000Z`);
      const unavailable = new Set(profile.unavailableDates);
      const availableDates = Array.from({ length: 60 }, (_, offset) => {
        const date = new Date(todayDate.getTime() + offset * 86_400_000);
        return date.toISOString().slice(0, 10);
      }).filter((date) => {
        const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
        return day >= 1 && day <= 5 && !unavailable.has(date);
      });
      const filteredReviews = cursor
        ? artistReviews.filter((review) => review.createdAt < cursor.createdAt
          || (review.createdAt === cursor.createdAt && review.id < cursor.id))
        : artistReviews;
      const page = filteredReviews.slice(0, 10);
      const last = page.at(-1);
      return {
        artist: {
          ...publicProfile,
          viewerIsOwner,
          ratingAvg,
          ratingCount: artistReviews.length,
          responseSpeedLabel: "Response time not yet available",
          availableDates,
        },
        reviews: page.map((review) => ({
          id: review.id,
          reviewerName: "Verified client",
          rating: review.ratings.overall,
          text: review.text,
          reply: review.reply ?? "",
          createdAt: review.createdAt,
        })),
        nextCursor: filteredReviews.length > page.length && last
          ? { createdAt: last.createdAt, id: last.id }
          : null,
      };
    },

    getPublicArtistProfile: (async (slug: string, more?: { portfolioCursor?: PortfolioCursor; reviewCursor?: ReviewCursor }) => {
      if (more?.portfolioCursor) return { portfolio: await demoMorePortfolio(slug, more.portfolioCursor) };
      if (more?.reviewCursor) return { reviews: await demoMoreReviews(slug, more.reviewCursor) };
      return demoProfile(slug);
    }) as MarketplaceApi["getPublicArtistProfile"],

    async getClientOnboarding() {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Please sign in to continue.");
      return clientProgress(db, viewer);
    },

    async saveClientOnboarding(input, complete) {
      return mutate((db, viewer) => {
        if (!viewer.roles.includes("client")) throw new DomainError("forbidden", "Choose the client role before continuing.");
        const all = (db.clientOnboarding ??= {});
        const state = (all[viewer.id] ??= {
          step: 0, completedAt: null, displayName: "", clientType: "", organisationName: "", city: "", state: "",
          quickAnswers: {}, firstEventDate: "", termsAccepted: false,
        });
        const bad = (message: string): never => { throw new DomainError("invalid_input", message); };
        const step = input.step;
        if (step === undefined && !complete) bad("Choose an onboarding step to save.");
        if (step !== undefined) {
          if (!Number.isInteger(step) || step < 1 || step > 5) bad("Choose an onboarding step from 1 to 5.");
          const done = clientStepsDone(state);
          for (let previous = 1; previous < step; previous += 1) {
            if (!done[previous - 1]) bad(`Complete step ${previous} before saving step ${step}.`);
          }
          const data = (input.data ?? {}) as Record<string, unknown>;
          const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
          if (step === 2) {
            const displayName = text(data.displayName);
            if (!displayName || displayName.length > 80 || /[<>]/.test(displayName)) bad("Enter your name using plain text.");
            if (!(CLIENT_TYPES as readonly string[]).includes(text(data.clientType))) bad("Choose who you are hiring for.");
            const clientType = text(data.clientType) as ClientType;
            const organisation = text(data.organisationName);
            const needsOrganisation = CLIENT_TYPES_WITH_ORGANISATION.includes(clientType);
            if (needsOrganisation && !organisation) bad("Add your organisation's name.");
            let city = text(data.city);
            let cityState = stateForCity(city);
            if (city === CITY_OTHER) {
              if (!validOtherCity(data.cityOther)) bad("Enter your city using 2 to 40 letters.");
              if (!(CLIENT_STATES as readonly string[]).includes(text(data.state))) bad("Choose your state.");
              city = text(data.cityOther);
              cityState = text(data.state);
            } else if (!cityState) bad("Choose your city.");
            Object.assign(state, { displayName, clientType, organisationName: needsOrganisation ? organisation.slice(0, 120) : "", city, state: cityState });
            viewer.displayName = displayName;
            viewer.city = city;
          } else if (step === 3) {
            const answers = data.quickAnswers;
            const message = quickAnswersError(answers);
            if (message) bad(message);
            state.quickAnswers = { ...(answers as Record<string, string | string[]>) };
          } else if (step === 4) {
            const categories = data.categories;
            if (!Array.isArray(categories) || categories.length > 3 || categories.some((c) => !(ONBOARDING_CATEGORIES as readonly string[]).includes(c)) || new Set(categories).size !== categories.length) {
              bad("Choose up to 3 categories from the list.");
            }
            const band = data.budgetBand;
            if (band !== undefined && !(CLIENT_BUDGET_BANDS as readonly string[]).includes(band as string)) bad("Choose one of the listed budget bands.");
            const date = text(data.firstEventDate);
            if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < istDateOnly(new Date(Date.now() - 86_400_000)))) bad("Choose a date that has not passed.");
            const next: Record<string, string | string[]> = { ...state.quickAnswers, c2: categories as string[] };
            if (band) next.c4 = band as string; else delete next.c4;
            state.quickAnswers = next;
            state.firstEventDate = date;
          } else if (step === 5) {
            if (data.acceptTerms !== true) bad("Accept the Terms, Privacy Policy and Client Agreement to continue.");
            state.termsAccepted = true;
            viewer.legalConsents = {
              termsVersion: LEGAL_VERSIONS.terms,
              privacyVersion: LEGAL_VERSIONS.privacy,
              artistAgreementVersion: viewer.legalConsents?.artistAgreementVersion ?? "",
              clientAgreementVersion: LEGAL_VERSIONS.clientAgreement,
              adultConfirmed: true,
            };
          }
          state.step = Math.max(state.step, step);
        }
        if (complete) {
          const missing = clientMissing(state);
          if (missing.length) bad(`Add the following before finishing: ${missing.map((m) => m.label).join(", ")}.`);
          state.completedAt ??= now();
          state.step = 5;
        }
        ensureRole(viewer, "client");
        viewer.onboarding = { ...viewer.onboarding, client: state.completedAt ? "complete" : "draft" };
        if (state.completedAt) {
          const profile = {
            userId: viewer.id,
            accountType: state.clientType === "individual" ? "individual" as const : state.clientType === "company" ? "business" as const : "planner" as const,
            organisationName: state.organisationName,
            organisationRole: "",
            website: "",
            hiringInterests: (Array.isArray(state.quickAnswers.c2) ? state.quickAnswers.c2 : []) as CategorySlug[],
            typicalEventTypes: Array.isArray(state.quickAnswers.c3) ? state.quickAnswers.c3 : [],
            typicalBudgetInr: null,
            updatedAt: now(),
          };
          const index = db.clientProfiles.findIndex((c) => c.userId === viewer.id);
          if (index >= 0) db.clientProfiles[index] = profile; else db.clientProfiles.push(profile);
        }
        return clientProgress(db, viewer);
      });
    },

    /* Artist profile ----------------------------------------------- */

    async saveArtistProfile(patch: ArtistProfilePatch) {
      return mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        if (patch.displayName !== undefined && !patch.displayName.trim()) throw new DomainError("invalid_input", "Your artist name can't be empty.");
        if (patch.slug !== undefined && patch.slug !== profile.slug) {
          if (!isValidArtistSlug(patch.slug)) throw new DomainError("invalid_input", "That profile address is invalid or reserved.");
          if (db.artistProfiles.some((artist) => artist.slug === patch.slug && artist.ownerUserId !== viewer.id)) {
            throw new DomainError("conflict", "That profile address is taken.");
          }
          if (profile.slugChangedAt && Date.now() - Date.parse(profile.slugChangedAt) < 30 * 86_400_000) {
            throw new DomainError("conflict", "You can change your profile address once every 30 days.");
          }
          profile.slug = patch.slug;
          profile.slugChangedAt = now();
        }
        const safe = pick(patch, ARTIST_EDITABLE);
        const plain = (value: string, maximum: number) => value
          .replace(/<[^>]*>/g, " ")
          .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, maximum);
        if (safe.bio !== undefined) safe.bio = plain(safe.bio, 1_500);
        if (safe.tagline !== undefined) safe.tagline = plain(safe.tagline, 90);
        if (safe.displayName !== undefined) safe.displayName = plain(safe.displayName, 120);
        if (safe.city !== undefined) safe.city = plain(safe.city, 80);
        if (safe.state !== undefined) safe.state = plain(safe.state, 80);
        if (safe.equipmentNotes !== undefined) safe.equipmentNotes = plain(safe.equipmentNotes, 1_000);
        if (patch.tattooHygieneConfirmed && profile.primaryCategory !== "tattoo-artists") {
          throw new DomainError("invalid_input", "Tattoo hygiene confirmation is only available for tattoo profiles.");
        }
        if (patch.tattooHygieneConfirmed) profile.tattooHygieneConfirmedAt = now();
        Object.assign(profile, safe, { updatedAt: now() });
        const gate = artistPublishGate(profile, viewer);
        if (profile.published && !gate.canPublish) profile.published = false;
        return { saved: true as const, publishGate: gate };
      });
    },

    async updateArtistProfile(patch) {
      const editable = { ...patch };
      delete editable.slug;
      delete editable.tattooHygieneConfirmed;
      await market.saveArtistProfile(editable);
    },

    async listMyServices() {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Please sign in to continue.");
      return ownArtistProfile(db, viewer).packages.map(toManagedService);
    },

    async createService(input) {
      return mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        validateManagedService(input);
        if (profile.packages.length >= 8) {
          throw new DomainError("invalid_input", "You can have up to eight services.");
        }
        const created = managedToPackage(input, id("service"), true);
        profile.packages.push(created);
        profile.updatedAt = now();
        return toManagedService(created);
      });
    },

    async updateService(serviceId, patch) {
      return mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        const index = profile.packages.findIndex((pkg) => pkg.id === serviceId);
        if (index < 0) throw new DomainError("not_found", "This service could not be found.");
        const current = toManagedService(profile.packages[index]!);
        const updated = { ...current, ...patch };
        validateManagedService(updated);
        profile.packages[index] = managedToPackage(updated, serviceId, current.isActive);
        profile.updatedAt = now();
        return toManagedService(profile.packages[index]!);
      });
    },

    async toggleService(serviceId, isActive) {
      return mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        const service = profile.packages.find((pkg) => pkg.id === serviceId);
        if (!service) throw new DomainError("not_found", "This service could not be found.");
        service.isActive = isActive;
        profile.updatedAt = now();
        return toManagedService(service);
      });
    },

    async deleteService(serviceId) {
      return mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        profile.packages = profile.packages.filter((pkg) => pkg.id !== serviceId);
        profile.updatedAt = now();
        return { deactivated: false };
      });
    },

    async listMyPortfolio() {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Please sign in to continue.");
      return structuredClone(ownArtistProfile(db, viewer).portfolio);
    },

    async addPortfolioItem(item) {
      return mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        if (!item.ownershipConfirmed) throw new DomainError("invalid_input", "Confirm you own or have permission to share this work.");
        const type = item.kind;
        const currentCount = profile.portfolio.filter((existing) => existing.type === type).length;
        const maxItems = type === "link" ? 5 : MEDIA_LIMITS[
          type === "image" ? "portfolioImage" : type === "video" ? "portfolioVideo" : "portfolioAudio"
        ].maxFiles;
        if (currentCount >= maxItems) throw new DomainError("invalid_input", "You have reached the portfolio limit for this media type.");
        let mediaUrl: string;
        let publicId: string | undefined;
        let videoId: string | undefined;
        let posterUrl: string | undefined;
        let durationSec: number | undefined;
        let bytes: number | undefined;
        if (item.kind === "link") {
          const parsed = parsePortfolioLink(item.url);
          if (!parsed) throw new DomainError("invalid_input", "Use an https link from YouTube, Vimeo, SoundCloud, Spotify, or Instagram.");
          mediaUrl = parsed.url;
          videoId = parsed.youtubeVideoId;
          posterUrl = videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : undefined;
        } else {
          const upload = uploadedMediaByPublicId.get(item.publicId);
          if (!upload) throw new DomainError("forbidden", "Choose a confirmed upload from this demo session.");
          mediaUrl = upload.url;
          publicId = upload.publicId;
          durationSec = upload.durationSec;
          bytes = upload.bytes;
        }
        const created = {
          type,
          title: clean(item.title, 80),
          caption: clean(item.caption, 240),
          mediaUrl,
          ...(publicId ? { publicId } : {}),
          ...(videoId ? { videoId } : {}),
          ...(posterUrl ? { posterUrl } : {}),
          ...(durationSec === undefined ? {} : { durationSec }),
          ...(bytes === undefined ? {} : { bytes }),
          featured: profile.portfolio.length === 0,
          ownershipConfirmed: false,
          id: id("pf"),
        };
        profile.portfolio.push(created);
        profile.updatedAt = now();
        return structuredClone(created);
      });
    },

    async updatePortfolioItem(itemId, patch) {
      mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        const item = profile.portfolio.find((p) => p.id === itemId);
        if (!item) throw new DomainError("not_found", "Portfolio item not found.");
        const safe = pick(patch, PORTFOLIO_EDITABLE);
        if (safe.title !== undefined) safe.title = clean(safe.title, 80);
        if (safe.caption !== undefined) safe.caption = clean(safe.caption, 240);
        Object.assign(item, safe);
        profile.updatedAt = now();
      });
    },

    async removePortfolioItem(itemId) {
      mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        const wasCover = profile.portfolio.some((item) => item.id === itemId && item.featured);
        profile.portfolio = profile.portfolio.filter((p) => p.id !== itemId);
        if (wasCover && profile.portfolio.length) {
          profile.portfolio = profile.portfolio.map((item, index) => ({ ...item, featured: index === 0 }));
        }
        profile.updatedAt = now();
      });
    },

    async reorderPortfolio(itemIds) {
      mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        const byId = new Map(profile.portfolio.map((p) => [p.id, p]));
        const ids = [...new Set(itemIds)].filter((portfolioId) => byId.has(portfolioId));
        const ordered = ids.map((portfolioId) => byId.get(portfolioId)!);
        const remaining = profile.portfolio.filter((item) => !ids.includes(item.id));
        profile.portfolio = [...ordered, ...remaining];
        profile.updatedAt = now();
      });
    },

    async setCoverItem(itemId) {
      return mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        const selected = profile.portfolio.find((item) => item.id === itemId);
        if (!selected) throw new DomainError("not_found", "Portfolio item not found.");
        profile.portfolio = profile.portfolio.map((item) => ({ ...item, featured: item.id === itemId }));
        profile.updatedAt = now();
      });
    },

    async setUnavailableDates(dates) {
      mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        profile.unavailableDates = [...new Set(dates)].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
        profile.updatedAt = now();
      });
    },

    async getMyAvailability(from, to): Promise<ArtistAvailability> {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Sign in to manage availability.");
      const profile = ownArtistProfile(db, viewer);
      const span = calendarDayDistance(from, to);
      if (span < 0 || span > 365) throw new DomainError("invalid_input", "Choose a date range of up to 366 days.");
      const bookings = db.bookings.filter((booking) => (
        booking.artistUserId === viewer.id
        && booking.eventDate >= from
        && booking.eventDate <= to
        && ["awaiting_payment", "confirmed", "in_progress", "completion_pending"].includes(booking.status)
      ));
      const dates = Array.from({ length: span + 1 }, (_, index) => addCalendarDays(from, index)).map((date) => {
        const result = isDateBookable({
          date,
          now: clock(),
          rules: demoAvailabilityRules,
          blockedDates: profile.unavailableDates.map((blockedDate) => ({ date: blockedDate, reason: "manual" as const })),
          confirmedBookingsOnDate: bookings.filter((booking) => booking.eventDate === date).length,
        });
        return result.ok ? { date, available: true } : { date, available: false, reason: result.reason };
      });
      return {
        rules: structuredClone(demoAvailabilityRules),
        dates,
        blockedDates: profile.unavailableDates.map((blockedDate) => ({ date: blockedDate, reason: "manual" as const })),
        bookings: bookings.map((booking) => ({
          id: booking.id,
          date: booking.eventDate,
          title: booking.title,
          status: booking.status,
        })),
      };
    },

    async saveAvailabilityRules(rules) {
      mutate(() => {
        demoAvailabilityRules = structuredClone(rules);
      });
    },

    async blockDates(dates, _reason) {
      mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        const uniqueDates = [...new Set(dates)];
        const booked = db.bookings.find((booking) => booking.artistUserId === viewer.id
          && uniqueDates.includes(booking.eventDate)
          && ["awaiting_payment", "confirmed", "in_progress", "completion_pending"].includes(booking.status));
        if (booked) throw new DomainError("conflict", `A booking already holds ${booked.eventDate}; it can't be manually blocked.`);
        profile.unavailableDates = [...new Set([...profile.unavailableDates, ...uniqueDates])].sort();
        profile.updatedAt = now();
      });
    },

    async unblockDates(dates) {
      mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        profile.unavailableDates = profile.unavailableDates.filter((blockedDate) => !dates.includes(blockedDate));
        profile.updatedAt = now();
      });
    },

    async getPublicAvailabilityMany(slugs, from, to) {
      const answers: Record<string, PublicAvailability> = {};
      for (const slug of new Set(slugs)) {
        try {
          answers[slug] = await this.getPublicAvailability(slug, from, to);
        } catch (error) {
          if (!(isDomainError(error) && error.code === "not_found")) throw error;
        }
      }
      return answers;
    },

    async getPublicAvailability(slug, from, to): Promise<PublicAvailability> {
      const db = load();
      const profile = db.artistProfiles.find((artist) => artist.slug === slug && artist.published);
      if (!profile) throw new DomainError("not_found", "This artist profile isn't available.");
      const span = calendarDayDistance(from, to);
      if (span < 0 || span > 365) throw new DomainError("invalid_input", "Choose a date range of up to 366 days.");
      const bookings = db.bookings.filter((booking) => (
        booking.artistUserId === profile.ownerUserId
        && booking.eventDate >= from
        && booking.eventDate <= to
        && ["awaiting_payment", "confirmed", "in_progress", "completion_pending"].includes(booking.status)
      ));
      const blocked = profile.unavailableDates.map((blockedDate) => ({ date: blockedDate, reason: "manual" as const }));
      return {
        dates: Array.from({ length: span + 1 }, (_, index) => addCalendarDays(from, index)).map((date) => ({
          date,
          available: isDateBookable({
            date,
            now: clock(),
            rules: demoAvailabilityRules,
            blockedDates: blocked,
            confirmedBookingsOnDate: bookings.filter((booking) => booking.eventDate === date).length,
          }).ok,
        })),
      };
    },

    /* Client ------------------------------------------------------- */

    async toggleSavedArtist(artistProfileId, saved) {
      return mutate((db, viewer) => {
        ensureRole(viewer, "client");
        const profile = db.artistProfiles.find((a) => a.id === artistProfileId && a.published);
        if (!profile) throw new DomainError("not_found", "Artist not found.");
        if (profile.ownerUserId === viewer.id) throw new DomainError("invalid_input", "You can't save your own profile.");
        const existing = db.savedArtists.findIndex((s) => s.userId === viewer.id && s.artistProfileId === artistProfileId);
        const want = saved ?? existing < 0;
        if (!want) {
          if (existing >= 0) db.savedArtists.splice(existing, 1);
          return false;
        }
        if (existing >= 0) return true;
        if (db.savedArtists.filter((s) => s.userId === viewer.id).length >= MAX_SAVED_ARTISTS) {
          throw new DomainError("conflict", `You can save up to ${MAX_SAVED_ARTISTS} artists. Remove one to save another.`);
        }
        db.savedArtists.push({ userId: viewer.id, artistProfileId, savedAt: new Date().toISOString() });
        return true;
      });
    },

    async listSavedArtists(cursor) {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Please sign in to continue.");
      const snapshot = buildSnapshot(db);
      const rows = db.savedArtists
        .filter((s) => s.userId === viewer.id)
        .map((s, index) => ({ ...s, savedAt: s.savedAt ?? new Date(0).toISOString(), index }))
        .sort((a, b) => b.savedAt.localeCompare(a.savedAt) || b.index - a.index);
      const offset = cursor ? Math.max(0, Number.parseInt(cursor, 10) || 0) : 0;
      const page = rows.slice(offset, offset + 12);
      const items = page.flatMap((row) => {
        const artist = snapshot.artists.find((a) => a.id === row.artistProfileId && a.published);
        return artist ? [{ ...artistToCard(artist, snapshot.reviews), savedAt: row.savedAt }] : [];
      });
      return {
        items,
        nextCursor: offset + 12 < rows.length ? String(offset + 12) : null,
        hiddenCount: page.length - items.length,
      };
    },

    /* Gigs --------------------------------------------------------- */

    async saveGig(input, { gigId, publish }) {
      return mutate((db, viewer) => {
        ensureRole(viewer, "client");
        if (publish) {
          const problems = validateGigForPublish(input, today());
          if (problems.length) throw new DomainError("invalid_input", problems[0]);
        }
        const client = db.clientProfiles.find((c) => c.userId === viewer.id);
        const sanitized = {
          ...(pick(input, GIG_EDITABLE) as Pick<EventGig, (typeof GIG_EDITABLE)[number]>),
          title: clean(input.title, 140),
          description: clean(input.description, 4000),
          requirements: clean(input.requirements, 2000),
          deliverables: clean(input.deliverables, 2000),
          specialInstructions: clean(input.specialInstructions, 2000),
          references: clean(input.references, 1000),
          equipmentAndSpaceNotes: clean(input.equipmentAndSpaceNotes, 1000),
          artistsNeeded: Math.max(1, Math.min(50, Math.round(input.artistsNeeded))),
        };
        if (gigId) {
          const gig = db.gigs.find((g) => g.id === gigId);
          if (!gig || gig.clientId !== viewer.id) throw new DomainError("not_found", "Gig not found.");
          const status = publish && gig.status === "draft" ? "open" : gig.status;
          Object.assign(gig, sanitized, { status, updatedAt: now() });
          audit(db, viewer.id, "gig.updated", "gig", gig.id);
          return { ...gig };
        }
        const gig = {
          ...sanitized,
          status: publish ? ("open" as const) : ("draft" as const),
          id: id("gig"),
          isSample: false,
          clientId: viewer.id,
          clientDisplayName: client?.organisationName || viewer.displayName,
          clientType: client?.accountType ?? "individual",
          createdAt: now(),
          updatedAt: now(),
        };
        db.gigs.unshift(gig);
        audit(db, viewer.id, publish ? "gig.published" : "gig.draft_created", "gig", gig.id);
        return { ...gig };
      });
    },

    async saveGigDraft(patch, gigId) {
      const parsed = createGigPatchSchema(new Date(now())).safeParse(patch);
      if (!parsed.success) throw new DomainError("invalid_input", parsed.error.issues[0]?.message ?? "Check the gig details.");
      const cleanPatch = parsed.data;
      if ([cleanPatch.title, cleanPatch.description].some((value) => value && findContactDetails(value).length > 0)) {
        throw new DomainError("invalid_input", CLIENT_GIG_CONTACT_MESSAGE);
      }
      return mutate((db, viewer) => {
        ensureRole(viewer, "client");
        const existing = gigId ? db.gigs.find((gig) => gig.id === gigId && gig.clientId === viewer.id) : undefined;
        if (gigId && !existing) throw new DomainError("not_found", "Gig not found.");
        if (!existing) {
          const todayIst = istDateOnly(new Date(now()));
          const createdToday = db.gigs.filter((gig) =>
            gig.clientId === viewer.id && istDateOnly(new Date(gig.createdAt)) === todayIst,
          ).length;
          if (createdToday >= 10) throw new DomainError("rate_limited", "You can create up to 10 gigs per day.");
          if (db.gigs.filter((gig) => gig.clientId === viewer.id && gig.status === "draft").length >= 20) {
            throw new DomainError("rate_limited", "You can keep up to 20 gig drafts.");
          }
        }
        if (existing && existing.status !== "draft") {
          const hasApplications = db.applications.some((application) => application.gigId === existing.id);
          if (hasApplications && (
            (cleanPatch.category !== undefined && cleanPatch.category !== existing.category)
            || (cleanPatch.secondaryCategories !== undefined
              && JSON.stringify(cleanPatch.secondaryCategories) !== JSON.stringify(existing.secondaryCategories ?? []))
            || (cleanPatch.eventDate !== undefined && cleanPatch.eventDate !== existing.eventDate)
          )) {
            throw new DomainError("invalid_transition", "You can't change the category or event date after an artist has applied. Close this gig and post a new one instead.");
          }
          const safeFields = new Set(["description", "budgetMinPaise", "budgetMaxPaise", "durationHours", "category", "secondaryCategories", "eventDate"]);
          const forbidden = Object.keys(cleanPatch).find((key) => !safeFields.has(key));
          if (forbidden) throw new DomainError("invalid_transition", "Published gigs can only update the description, increase the budget, or change duration.");
          if (
            (cleanPatch.budgetMinPaise !== undefined && cleanPatch.budgetMinPaise < (existing.budgetMinInr ?? 0) * 100)
            || (cleanPatch.budgetMaxPaise !== undefined && cleanPatch.budgetMaxPaise < (existing.budgetMaxInr ?? 0) * 100)
          ) throw new DomainError("invalid_transition", "You can increase, but not lower, a published gig's budget.");
        }
        const client = db.clientProfiles.find((profile) => profile.userId === viewer.id);
        const minBudget = cleanPatch.budgetMinPaise === undefined ? existing?.budgetMinInr : cleanPatch.budgetMinPaise / 100;
        const maxBudget = cleanPatch.budgetMaxPaise === undefined ? existing?.budgetMaxInr : cleanPatch.budgetMaxPaise / 100;
        if (minBudget != null && maxBudget != null && maxBudget < minBudget) {
          throw new DomainError("invalid_input", "The maximum budget must be at least the minimum.");
        }
        if (minBudget != null && maxBudget != null && maxBudget > minBudget * 10) {
          throw new DomainError("invalid_input", "The maximum budget can't be more than 10 times the minimum.");
        }
        const values = {
          id: existing?.id ?? id("gig"),
          isSample: false,
          clientId: viewer.id,
          clientDisplayName: client?.organisationName || viewer.displayName,
          clientType: client?.accountType ?? "individual",
          title: cleanPatch.title ?? existing?.title ?? "",
          category: cleanPatch.category ?? existing?.category ?? "music-and-bands",
          secondaryCategories: cleanPatch.secondaryCategories ?? existing?.secondaryCategories ?? [],
          eventType: cleanPatch.venueType ?? existing?.eventType ?? "indoor",
          description: cleanPatch.description ?? existing?.description ?? "",
          eventDate: cleanPatch.eventDate ?? existing?.eventDate ?? "",
          startTime: cleanPatch.startTime ?? existing?.startTime ?? "19:00",
          endTime: existing?.endTime ?? "",
          city: cleanPatch.city ?? existing?.city ?? "",
          venueType: cleanPatch.venueType ?? existing?.venueType ?? "indoor",
          headcount: cleanPatch.headcount ?? existing?.headcount,
          venueArea: existing?.venueArea ?? "",
          workingMode: existing?.workingMode ?? "on_site" as const,
          artistsNeeded: cleanPatch.headcount ?? existing?.artistsNeeded ?? 1,
          durationSummary: cleanPatch.durationHours ? `${cleanPatch.durationHours} hours` : existing?.durationSummary ?? "",
          requirements: existing?.requirements ?? "",
          deliverables: existing?.deliverables ?? "",
          specialInstructions: existing?.specialInstructions ?? "",
          references: existing?.references ?? "",
          equipmentAndSpaceNotes: existing?.equipmentAndSpaceNotes ?? "",
          budgetMode: "range" as const,
          budgetMinInr: minBudget ?? null,
          budgetMaxInr: maxBudget ?? null,
          travelCovered: existing?.travelCovered ?? false,
          applicationDeadline: existing?.applicationDeadline ?? "",
          experiencePreference: existing?.experiencePreference ?? "",
          locationPreference: existing?.locationPreference ?? "",
          status: existing?.status ?? "draft" as const,
          urgent: existing?.urgent ?? false,
          createdAt: existing?.createdAt ?? now(),
          updatedAt: now(),
        };
        const gig = values satisfies EventGig;
        if (existing) Object.assign(existing, gig);
        else db.gigs.unshift(gig);
        return { id: gig.id };
      });
    },

    async publishGig(gigId) {
      return mutate((db, viewer) => {
        ensureRole(viewer, "client");
        const gig = db.gigs.find((candidate) => candidate.id === gigId && candidate.clientId === viewer.id);
        if (!gig) throw new DomainError("not_found", "Gig not found.");
        if (gig.status === "closed" || gig.status === "filled") throw new DomainError("invalid_transition", "This gig can no longer be published.");
        const missing = gigPublishMissingFields({
          ...gig,
          venueType: gig.venueType || "indoor",
          durationHours: Number.parseFloat(gig.durationSummary),
          budgetMinPaise: gig.budgetMinInr === null ? undefined : Math.round(gig.budgetMinInr * 100),
          budgetMaxPaise: gig.budgetMaxInr === null ? undefined : Math.round(gig.budgetMaxInr * 100),
        }, new Date(now()));
        if (missing.length) throw new DomainError("invalid_input", missing[0]!);
        if (viewer.onboarding.client !== "complete") {
          throw new DomainError("invalid_transition", "Complete client onboarding before publishing.");
        }
        if (gig.status !== "open" && db.gigs.filter((candidate) =>
          candidate.clientId === viewer.id && candidate.status === "open" && candidate.id !== gig.id,
        ).length >= 5) {
          throw new DomainError("rate_limited", "You can have up to 5 open gigs at a time.");
        }
        const publishedAt = new Date(now());
        const dayBefore = addCalendarDays(gig.eventDate, -1);
        const eventEnd = new Date(`${dayBefore}T23:59:00+05:30`);
        const thirtyDays = new Date(publishedAt.valueOf() + 30 * 24 * 60 * 60 * 1_000);
        gig.status = "open";
        gig.applicationDeadline = new Date(Math.min(eventEnd.valueOf(), thirtyDays.valueOf())).toISOString();
        gig.urgent = gig.eventDate <= addCalendarDays(istDateOnly(publishedAt), 7);
        gig.updatedAt = now();
        return { id: gig.id };
      });
    },

    async setGigStatus(gigId, status) {
      mutate((db, viewer) => {
        ensureRole(viewer, "client");
        const gig = db.gigs.find((g) => g.id === gigId);
        if (!gig || gig.clientId !== viewer.id) throw new DomainError("not_found", "Gig not found.");
        if (gig.status === "closed" || gig.status === "filled" || (status === "open" && gig.status === "draft")) {
          throw new DomainError("invalid_transition", "This gig can't transition to that status.");
        }
        assertGigTransition(gig.status, status);
        if (status === "open") {
          const missing = gigPublishMissingFields({
            ...gig,
            venueType: gig.venueType || "indoor",
            durationHours: Number.parseFloat(gig.durationSummary),
            budgetMinPaise: gig.budgetMinInr === null ? undefined : Math.round(gig.budgetMinInr * 100),
            budgetMaxPaise: gig.budgetMaxInr === null ? undefined : Math.round(gig.budgetMaxInr * 100),
          }, new Date(now()));
          if (missing.length) throw new DomainError("invalid_input", missing[0]!);
          if (db.gigs.filter((candidate) =>
            candidate.clientId === viewer.id && candidate.status === "open" && candidate.id !== gig.id,
          ).length >= 5) throw new DomainError("rate_limited", "You can have up to 5 open gigs at a time.");
        }
        if (status === "closed") {
          for (const application of db.applications.filter((item) => item.gigId === gig.id && item.status === "submitted")) {
            const thread = application.conversationId
              ? db.conversations.find((conversation) => conversation.id === application.conversationId)
              : undefined;
            if (!thread) continue;
            const body = `The client has closed "${gig.title}" and is no longer reviewing applications. Thank you for your interest.`;
            thread.messages.push({
              id: id("msg"),
              conversationId: thread.id,
              senderUserId: null,
              senderRole: "system",
              senderName: "Cultgig",
              body,
              kind: "system",
              proposalId: null,
              createdAt: now(),
            });
            thread.unreadCountByUser = {
              ...thread.unreadCountByUser,
              [application.artistUserId]: (thread.unreadCountByUser?.[application.artistUserId] ?? 0) + 1,
            };
            notify(db, application.artistUserId, "system", "Gig application update", `The client closed "${gig.title}". Thank you for applying.`, `/messages/${thread.id}`);
          }
        }
        gig.status = status;
        if (status === "open") {
          const nowDate = new Date(now());
          const eventEnd = new Date(`${addCalendarDays(gig.eventDate, -1)}T23:59:00+05:30`);
          const thirtyDays = new Date(nowDate.valueOf() + 30 * 24 * 60 * 60 * 1_000);
          gig.applicationDeadline = new Date(Math.min(eventEnd.valueOf(), thirtyDays.valueOf())).toISOString();
          gig.urgent = gig.eventDate <= addCalendarDays(istDateOnly(nowDate), 7);
        }
        gig.updatedAt = now();
        audit(db, viewer.id, `gig.${status}`, "gig", gig.id);
      });
    },

    async listMyGigs(filters = {}): Promise<ClientGigPage> {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Sign in to view your gigs.");
      ensureRole(viewer, "client");
      const owned = db.gigs
        .filter((gig) => gig.clientId === viewer.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      const counts: ClientGigCounts = { draft: 0, open: 0, paused: 0, filled: 0, closed: 0 };
      for (const gig of owned) counts[gig.status] += 1;
      const filtered = owned.filter((gig) => !filters.status || gig.status === filters.status);
      const cursorId = filters.cursor ? decodeURIComponent(atob(filters.cursor)) : null;
      const cursorIndex = cursorId ? filtered.findIndex((gig) => gig.id === cursorId) : -1;
      const start = cursorId && cursorIndex >= 0 ? cursorIndex + 1 : 0;
      const selected = filtered.slice(start, start + 21);
      return {
        items: selected.slice(0, 20).map((gig) => {
          const applications = db.applications.filter((application) =>
            application.gigId === gig.id && application.status !== "withdrawn",
          );
          return {
            gig,
            applicationCount: applications.length,
            newApplicationCount: applications.filter((application) => application.status === "submitted").length,
            shortlistedCount: applications.filter((application) => application.status === "shortlisted").length,
          };
        }),
        counts,
        nextCursor: selected.length > 20 ? btoa(encodeURIComponent(selected[19]!.id)) : null,
      };
    },

    async getMyGig(gigId): Promise<ClientGigDetail> {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Sign in to view this gig.");
      ensureRole(viewer, "client");
      const gig = db.gigs.find((item) => item.id === gigId && item.clientId === viewer.id);
      if (!gig) throw new DomainError("not_found", "Gig not found.");
      const byStatus: ClientGigDetail["applicantSummary"]["byStatus"] = {
        submitted: 0, shortlisted: 0, in_negotiation: 0, accepted: 0, declined: 0, withdrawn: 0,
      };
      for (const application of db.applications.filter((item) => item.gigId === gig.id)) byStatus[application.status] += 1;
      return {
        gig,
        applicantSummary: {
          total: Object.values(byStatus).reduce((sum, count) => sum + count, 0) - byStatus.withdrawn,
          byStatus,
        },
      };
    },

    async listGigApplicants(filters): Promise<GigApplicantPage> {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Sign in to view applicants.");
      ensureRole(viewer, "client");
      const gig = db.gigs.find((item) => item.id === filters.gigId && item.clientId === viewer.id);
      if (!gig) throw new DomainError("not_found", "Gig not found.");
      const sort = filters.sort ?? "best_match";
      const applicants = db.applications
        .filter((application) => application.gigId === gig.id && (!filters.status || application.status === filters.status))
        .flatMap((application) => {
          const artist = db.artistProfiles.find((profile) => profile.id === application.artistProfileId);
          if (!artist) return [];
          const portfolioImage = artist.portfolio.find((item) => item.type === "image" && item.publicId);
          const match = scoreGigMatch({
            category: gig.category,
            city: gig.city,
            eventType: gig.title,
            budgetMinPaise: gig.budgetMinInr == null ? null : gig.budgetMinInr * 100,
            budgetMaxPaise: gig.budgetMaxInr == null ? null : gig.budgetMaxInr * 100,
          }, {
            primaryCategory: artist.primaryCategory,
            secondaryCategories: artist.secondaryCategories,
            city: artist.city,
            serviceCities: artist.travelCities,
            quickAnswers: {},
          });
          return [{
            applicationId: application.id,
            status: application.status,
            quotePaise: application.quotedAmountPaise + application.travelCostPaise,
            coverNote: application.message,
            submittedAt: application.createdAt,
            artist: artistToCard(artist, db.reviews),
            portfolioPreview: portfolioImage?.publicId
              ? { publicId: portfolioImage.publicId, title: portfolioImage.title }
              : null,
            matchReasons: match.reasons,
            score: match.score,
          }];
        });
      applicants.sort((a, b) => {
        if (sort === "lowest_quote") return a.quotePaise - b.quotePaise || b.submittedAt.localeCompare(a.submittedAt) || a.applicationId.localeCompare(b.applicationId);
        if (sort === "highest_rating") return b.artist.ratingAvg - a.artist.ratingAvg || b.submittedAt.localeCompare(a.submittedAt) || a.applicationId.localeCompare(b.applicationId);
        if (sort === "newest") return b.submittedAt.localeCompare(a.submittedAt) || a.applicationId.localeCompare(b.applicationId);
        return b.score - a.score || b.artist.ratingAvg - a.artist.ratingAvg || b.submittedAt.localeCompare(a.submittedAt) || a.applicationId.localeCompare(b.applicationId);
      });
      const cursorId = filters.cursor ? decodeURIComponent(atob(filters.cursor)) : null;
      const cursorIndex = cursorId ? applicants.findIndex((applicant) => applicant.applicationId === cursorId) : -1;
      const start = cursorId && cursorIndex >= 0 ? cursorIndex + 1 : 0;
      const selected = applicants.slice(start, start + 21);
      return {
        items: selected.slice(0, 20).map(({ score: _score, ...applicant }) => applicant),
        nextCursor: selected.length > 20 ? btoa(encodeURIComponent(selected[19]!.applicationId)) : null,
      };
    },

    async listOpenGigs(filters: OpenGigFilters = {}): Promise<OpenGigPage> {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Sign in to discover gigs.");
      const artist = ownArtistProfile(db, viewer);
      const q = filters.q?.trim().toLowerCase() ?? "";
      const categories = filters.category ? [filters.category] : [artist.primaryCategory, ...artist.secondaryCategories];
      const sort = filters.sort ?? "best_match";
      const eligible = db.gigs
        .filter((gig) => gig.status === "open" && gig.applicationDeadline >= today() && gig.clientId !== viewer.id)
        .filter((gig) => categories.includes(gig.category))
        .filter((gig) => !q || gig.title.toLowerCase().includes(q))
        .filter((gig) => !filters.city || gig.city.toLowerCase() === filters.city.toLowerCase())
        .filter((gig) => !filters.from || gig.eventDate >= filters.from)
        .filter((gig) => !filters.to || gig.eventDate <= filters.to)
        .filter((gig) => filters.minimumBudgetPaise === undefined || gig.budgetMaxInr === null || gig.budgetMaxInr * 100 >= filters.minimumBudgetPaise)
        .map((gig) => toArtistGig(db, gig, artist))
        .filter((gig) => filters.includeApplied || !gig.applied)
        .sort((a, b) => {
          if (sort === "closing_soon") return a.applicationDeadline.localeCompare(b.applicationDeadline) || b.createdAt.localeCompare(a.createdAt);
          if (sort === "highest_budget") return (b.budgetMaxInr ?? 0) - (a.budgetMaxInr ?? 0) || b.createdAt.localeCompare(a.createdAt);
          if (sort === "newest") return b.createdAt.localeCompare(a.createdAt);
          return b.matchScore - a.matchScore || b.createdAt.localeCompare(a.createdAt);
        });
      const cursorIndex = filters.cursor ? eligible.findIndex((gig) => gig.id === filters.cursor) : -1;
      const start = filters.cursor ? cursorIndex + 1 : 0;
      const items = eligible.slice(start, start + 20);
      return {
        items,
        nextCursor: eligible.length > start + 20 ? items.at(-1)?.id ?? null : null,
      };
    },

    async getGig(gigId) {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Sign in to view this gig.");
      const artist = ownArtistProfile(db, viewer);
      const gig = db.gigs.find((item) => item.id === gigId
        && item.status === "open"
        && item.applicationDeadline >= today()
        && item.clientId !== viewer.id);
      if (!gig) throw new DomainError("not_found", "This gig isn't available.");
      return toArtistGig(db, gig, artist);
    },

    async saveOpenGig(gigId) {
      return mutate((db, viewer) => {
        const artist = ownArtistProfile(db, viewer);
        const gig = db.gigs.find((item) => item.id === gigId
          && item.status === "open"
          && item.applicationDeadline >= today()
          && item.clientId !== viewer.id);
        if (!gig) throw new DomainError("not_found", "This gig isn't available.");
        const existing = db.savedGigs.find((saved) => saved.artistUserId === viewer.id && saved.gigId === gigId);
        if (existing) return { saved: true as const };
        if (db.savedGigs.filter((saved) => saved.artistUserId === viewer.id).length >= 100) {
          throw new DomainError("invalid_input", "You can save up to 100 gigs.");
        }
        db.savedGigs.push({ artistUserId: viewer.id, gigId });
        return { saved: true as const };
      });
    },

    async unsaveGig(gigId) {
      mutate((db, viewer) => {
        db.savedGigs = db.savedGigs.filter((saved) => !(saved.artistUserId === viewer.id && saved.gigId === gigId));
      });
      return { saved: false as const };
    },

    async listSavedGigs() {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Sign in to view saved gigs.");
      const artist = ownArtistProfile(db, viewer);
      return db.savedGigs
        .filter((saved) => saved.artistUserId === viewer.id)
        .map((saved) => db.gigs.find((gig) => gig.id === saved.gigId))
        .filter((gig): gig is EventGig => Boolean(gig && gig.status === "open" && gig.applicationDeadline >= today() && gig.clientId !== viewer.id))
        .map((gig) => toArtistGig(db, gig, artist));
    },

    /* Applications ------------------------------------------------- */

    async applyToGig(input) {
      return mutate((db, viewer) => {
        const profile = ownArtistProfile(db, viewer);
        if (!profile.published) throw new DomainError("invalid_transition", "Publish your artist profile before applying to gigs.");
        const gig = db.gigs.find((g) => g.id === input.gigId);
        if (!gig) throw new DomainError("not_found", "Gig not found.");
        assertCanApply({ gig, artistProfileId: profile.id, artistUserId: viewer.id, existing: db.applications, today: today() });
        assertApplicationDraft(input);
        if (input.serviceId && !profile.packages.some((item) => item.id === input.serviceId)) {
          throw new DomainError("invalid_input", "Choose one of your active services.");
        }
        if (profile.unavailableDates.includes(gig.eventDate)) throw new DomainError("conflict", "You've blocked the event date on your calendar.");
        const sentToday = db.applications.filter((a) => a.artistProfileId === profile.id && istDateOnly(new Date(a.createdAt)) === istDateOnly(new Date(now())));
        if (sentToday.length >= DAILY_APPLICATION_LIMIT) {
          throw new DomainError("rate_limited", `You can send up to ${DAILY_APPLICATION_LIMIT} applications a day. Try again tomorrow.`);
        }
        const app: GigApplication = {
          id: id("app"),
          gigId: gig.id,
          artistProfileId: profile.id,
          artistUserId: viewer.id,
          message: clean(input.coverNote, COVER_NOTE_MAX),
          quotedAmountPaise: input.quotePaise,
          scopeSummary: "",
          portfolioItemIds: [],
          availabilityConfirmed: true,
          travelCostPaise: 0,
          equipmentNotes: "",
          validUntil: addCalendarDays(today(), OFFER_EXPIRY_HOURS / 24),
          status: "submitted",
          conversationId: null,
          createdAt: now(),
          updatedAt: now(),
        };
        db.applications.unshift(app);
        openApplicationThread(db, gig, app, `${profile.displayName} applied with a quote of ${formatPaise(app.quotedAmountPaise)}.`);
        notify(db, gig.clientId, "application", `New application from ${profile.displayName}`, `${gig.title} · quote ${formatPaise(app.quotedAmountPaise)}`, `/client/gigs/${gig.id}`);
        audit(db, viewer.id, "application.submitted", "application", app.id);
        return { ...app };
      });
    },

    async withdrawApplication(applicationId) {
      mutate((db, viewer) => {
        const app = db.applications.find((a) => a.id === applicationId);
        if (!app || app.artistUserId !== viewer.id) throw new DomainError("not_found", "Application not found.");
        const thread = db.conversations.find((c) => c.id === app.conversationId);
        if (thread?.proposals.some((p) => p.status === "accepted")) {
          throw new DomainError("already_accepted", "An offer has already been accepted, so this application can't be withdrawn.");
        }
        assertApplicationTransition(app.status, "withdrawn", "artist");
        app.status = "withdrawn";
        app.updatedAt = now();
        if (thread) {
          thread.proposals = thread.proposals.map((p) => (p.status === "pending" ? { ...p, status: "withdrawn" as const, respondedAt: now() } : p));
          systemMessage(thread, `${viewer.displayName} withdrew this application.`, null);
        }
        const gig = db.gigs.find((g) => g.id === app.gigId);
        if (gig) notify(db, gig.clientId, "application", "An applicant withdrew", gig.title, `/client/gigs/${gig.id}`);
      });
    },

    async listMyApplications(filters = {}) {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Sign in to view your applications.");
      const mine = db.applications
        .filter((a) => a.artistUserId === viewer.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      const counts = { submitted: 0, shortlisted: 0, in_negotiation: 0, accepted: 0, declined: 0, withdrawn: 0 };
      for (const application of mine) counts[application.status] += 1;
      const matching = mine.filter((a) => !filters.status || a.status === filters.status);
      const start = filters.cursor ? matching.findIndex((a) => a.id === filters.cursor) + 1 : 0;
      const page = matching.slice(start, start + 20);
      return {
        items: page.map((a) => {
          const gig = db.gigs.find((g) => g.id === a.gigId);
          const thread = db.conversations.find((c) => c.id === a.conversationId);
          return {
            id: a.id,
            gigId: a.gigId,
            gig: gig ? { title: gig.title, eventDate: gig.eventDate, city: gig.city, clientDisplayName: gig.clientDisplayName } : null,
            coverNote: a.message,
            quotePaise: a.quotedAmountPaise + a.travelCostPaise,
            status: a.status,
            conversationId: a.conversationId,
            canWithdraw: ["submitted", "shortlisted", "in_negotiation"].includes(a.status),
            createdAt: a.createdAt,
            lastActivityAt: thread && thread.updatedAt > a.updatedAt ? thread.updatedAt : a.updatedAt,
          };
        }),
        nextCursor: matching.length > start + 20 ? page.at(-1)?.id ?? null : null,
        counts,
      };
    },

    async setApplicationStatus(applicationId, status, reason?: ApplicationDeclineReason) {
      mutate((db, viewer) => {
        const app = db.applications.find((a) => a.id === applicationId);
        const gig = app ? db.gigs.find((g) => g.id === app.gigId) : undefined;
        if (!app || !gig || gig.clientId !== viewer.id) throw new DomainError("not_found", "Application not found.");
        if (status === "declined" && !reason) throw new DomainError("invalid_input", "Choose a reason before declining this application.");
        if (!["submitted", "shortlisted"].includes(app.status)) {
          throw new DomainError("invalid_transition", "Only submitted or shortlisted applications can be changed here.");
        }
        if (app.status === status) return;
        assertApplicationTransition(app.status, status, "client");
        app.status = status;
        app.updatedAt = now();
        const declineNotice: Record<ApplicationDeclineReason, string> = {
          budget: "The client decided the budget wasn't the right fit this time.",
          style: "The client decided this event wasn't the right style fit this time.",
          availability: "The client chose an artist whose availability better matched the event.",
          chose_someone_else: "The client has chosen another artist for this event.",
          other: "The client decided not to move forward with this application.",
        };
        notify(
          db,
          app.artistUserId,
          status === "shortlisted" ? "shortlist" : "application",
          status === "shortlisted" ? "You've been shortlisted" : "Application update",
          status === "shortlisted" ? `The client shortlisted you for "${gig.title}".` : declineNotice[reason!],
          "/artist/applications",
        );
        audit(db, viewer.id, `application.${status}`, "application", app.id);
      });
    },

    async openApplicationConversation(applicationId) {
      return mutate((db, viewer) => {
        const app = db.applications.find((a) => a.id === applicationId);
        const gig = app ? db.gigs.find((g) => g.id === app.gigId) : undefined;
        if (!app || !gig) throw new DomainError("not_found", "Application not found.");
        ensureRole(viewer, "client");
        if (gig.clientId !== viewer.id) throw new DomainError("not_found", "Application not found.");
        if (["declined", "withdrawn"].includes(app.status)) throw new DomainError("invalid_transition", "This application is closed.");
        if (app.conversationId && db.conversations.some((thread) => thread.id === app.conversationId)) return app.conversationId;
        const thread = openApplicationThread(db, gig, app, `${viewer.displayName} opened a conversation. The application quote is recorded as Proposal v1.`);
        app.conversationId = thread.id;
        notify(db, app.artistUserId, "message", `${viewer.displayName} wants to discuss your application`, gig.title, `/messages/${thread.id}`);
        return thread.id;
      });
    },

    /* Conversations & proposals ----------------------------------- */

    async createInquiry({ artistProfileId, inquiry, message }) {
      return mutate((db, viewer) => {
        const profile = db.artistProfiles.find((p) => p.id === artistProfileId && p.published);
        if (!profile) throw new DomainError("not_found", "Artist not found.");
        const artistUserId = profile.ownerUserId;
        if (!artistUserId) throw new DomainError("not_found", "Artist not found.");
        if (artistUserId === viewer.id) throw new DomainError("forbidden", "You can't send an inquiry to your own profile.");
        if (isBlocked(db, artistUserId, viewer.id)) throw new DomainError("not_found", "This artist isn't accepting inquiries.");
        if (!inquiry.eventTitle.trim()) throw new DomainError("invalid_input", "Add a short title for your event.");
        if (!inquiry.eventDate) throw new DomainError("invalid_input", "Add the event date.");
        if (message.trim().length < 10) throw new DomainError("invalid_input", "Write a short message to the artist.");
        ensureRole(viewer, "client");
        const ts = now();
        const isStillOpen = (thread: ConversationThread) => {
          if (thread.artistUserId !== artistUserId || thread.clientUserId !== viewer.id || !thread.inquiry) return false;
          const expiry = Date.parse(thread.createdAt) + INQUIRY_EXPIRY_DAYS * 24 * 60 * 60 * 1000;
          return (thread.inquiryStatus === undefined || thread.inquiryStatus === "open") && expiry > Date.parse(ts);
        };
        if (db.conversations.some(isStillOpen)) {
          throw new DomainError("conflict", "You already have an open inquiry with this artist.");
        }
        const clientTodayCount = db.conversations.filter((thread) =>
          thread.clientUserId === viewer.id
          && thread.inquiry
          && istDateOnly(new Date(thread.createdAt)) === istDateOnly(clock()),
        ).length;
        if (clientTodayCount >= DAILY_INQUIRY_LIMIT) {
          throw new DomainError("rate_limited", "You can send up to 5 inquiries per day. Try again tomorrow.");
        }
        const dateStatus = isDateBookable({
          date: inquiry.eventDate,
          now: clock(),
          rules: demoAvailabilityRules,
          blockedDates: profile.unavailableDates.map((date) => ({ date, reason: "manual" as const })),
          confirmedBookingsOnDate: db.bookings.filter((booking) =>
            booking.artistUserId === artistUserId && booking.eventDate === inquiry.eventDate
            && ["awaiting_payment", "confirmed", "in_progress", "completion_pending"].includes(booking.status),
          ).length,
        });
        if (!dateStatus.ok) throw new DomainError("invalid_input", "The artist isn't available on that date. Choose another date.");
        const masked = maskPreBookingMessage(message);
        const thread: ConversationThread = {
          id: id("conv"),
          isSample: false,
          subject: clean(inquiry.eventTitle, 120),
          clientUserId: viewer.id,
          clientName: viewer.displayName,
          artistUserId,
          artistProfileId: profile.id,
          artistName: profile.displayName,
          artistSlug: profile.slug,
          category: profile.primaryCategory,
          city: inquiry.city || profile.city,
          gigId: null,
          applicationId: null,
          inquiry: { ...inquiry, requirements: clean(inquiry.requirements, 2000) },
          inquiryStatus: "open",
          bookingId: null,
          messages: [{ id: id("msg"), conversationId: "", senderUserId: viewer.id, senderRole: "client", senderName: viewer.displayName, body: masked.body, proposalId: null, createdAt: ts }],
          proposals: [],
          lastReadAt: { [viewer.id]: ts },
          createdAt: ts,
          updatedAt: ts,
        };
        thread.messages[0].conversationId = thread.id;
        db.conversations.unshift(thread);
        notify(db, artistUserId, "message", `New inquiry from ${viewer.displayName}`, thread.subject, `/messages/${thread.id}`);
        audit(db, viewer.id, "conversation.inquiry_started", "conversation", thread.id);
        return thread.id;
      });
    },

    listMyInquiries: (async (as?: "client") => {
      if (as === "client") return demoClientInquiries();
      return demoArtistInquiries();
    }) as MarketplaceApi["listMyInquiries"],

    async respondToInquiry(input: InquiryResponseInput): Promise<InquiryResponseResult> {
      return mutate((db, viewer) => {
        ensureRole(viewer, "artist");
        const thread = db.conversations.find((item) =>
          item.id === input.inquiryId && item.artistUserId === viewer.id && item.inquiry,
        );
        if (!thread) throw new DomainError("not_found", "Inquiry not found.");
        if (thread.inquiryStatus !== undefined && thread.inquiryStatus !== "open") {
          throw new DomainError("invalid_transition", "This inquiry is already closed.");
        }
        const expiryMs = Date.parse(thread.createdAt) + INQUIRY_EXPIRY_DAYS * 24 * 60 * 60 * 1000;
        if (!Number.isFinite(expiryMs) || expiryMs <= clock().valueOf()) {
          throw new DomainError("expired", "This inquiry has expired.");
        }
        const message = clean(input.message, 2000);
        if (!message) throw new DomainError("invalid_input", "Add a message before replying.");
        const masked = maskPreBookingMessage(message);
        const firstReply = !thread.messages.some((item) => item.senderRole === "artist");
        const profile = db.artistProfiles.find((item) => item.id === thread.artistProfileId);
        const updateResponseStats = () => {
          if (!firstReply || !profile) return;
          const elapsedMinutes = Math.max(0, (clock().valueOf() - Date.parse(thread.createdAt)) / 60_000);
          const stats = recordReplySample(profile.responseStats?.recentReplyMinutes ?? [], elapsedMinutes);
          profile.responseStats = {
            medianReplyMinutes: stats.medianReplyMinutes,
            recentReplyMinutes: stats.samples,
          };
        };
        const addReply = (body: string) => {
          const ts = now();
          thread.messages.push({
            id: id("msg"),
            conversationId: thread.id,
            senderUserId: viewer.id,
            senderRole: "artist",
            senderName: viewer.displayName,
            body,
            proposalId: null,
            createdAt: ts,
          });
          thread.updatedAt = ts;
        };

        if (input.kind === "send_offer") {
          const proposal = createProposal({
            thread,
            actor: actorFor(thread, viewer),
            draft: {
              amountPaise: input.amountPaise,
              eventDate: thread.inquiry!.eventDate,
              duration: clean(thread.inquiry!.duration || "To be confirmed", 120),
              deliverables: clean(thread.inquiry!.requirements, 1000),
              inclusions: [],
              exclusions: [],
              travelNotes: "",
              cancellationTerms: "",
              validUntil: addCalendarDays(today(), 3),
            },
            id: id("prop"),
            now: now(),
            today: today(),
          });
          thread.proposals = proposal.proposals;
          thread.inquiryStatus = "offer_sent";
          systemMessage(thread, `Proposal v${proposal.created.version} sent for ${formatPaise(proposal.created.amountPaise)}.`, proposal.created.id);
          if (masked.body) addReply(masked.body);
        } else if (input.kind === "ask_question") {
          addReply(masked.body);
        } else {
          if (!Object.hasOwn(INQUIRY_DECLINE_REASONS, input.declineReason)) {
            throw new DomainError("invalid_input", "Choose a reason for declining this inquiry.");
          }
          thread.inquiryStatus = "declined";
          systemMessage(thread, `Inquiry declined: ${INQUIRY_DECLINE_REASONS[input.declineReason]}.`);
          if (masked.body) addReply(masked.body);
        }
        updateResponseStats();
        notify(
          db,
          thread.clientUserId,
          input.kind === "decline" ? "system" : input.kind === "send_offer" ? "proposal" : "message",
          input.kind === "decline" ? `${viewer.displayName} declined your inquiry`
            : input.kind === "send_offer" ? `${viewer.displayName} sent you an offer`
              : `${viewer.displayName} replied to your inquiry`,
          thread.subject,
          `/messages/${thread.id}`,
        );
        return { kind: input.kind, conversationId: thread.id };
      });
    },

    async sendMessage(conversationId, body, attachments = []) {
      return mutate((db, viewer) => {
        const thread = findConversation(db, conversationId, viewer);
        const text = clean(body, 1000);
        if (!text && attachments.length === 0) throw new DomainError("invalid_input", "Write a message or attach an image first.");
        if (attachments.length > 3) throw new DomainError("invalid_input", "Attach no more than 3 images per message.");
        const other = otherParticipant(thread, viewer.id);
        if (isBlocked(db, other, viewer.id)) throw new DomainError("forbidden", READ_ONLY_MESSAGE);
        const role = participantRole(thread, viewer.id)!;
        const ts = now();
        const isFirstClientMessage = role === "client"
          && !thread.messages.some((message) => message.senderRole === "client" && message.kind === "user");
        const masked = text ? maskMessage(text, { contactsUnlocked: thread.contactsUnlocked === true }) : null;
        const result: ChatMessage = {
          id: id("msg"),
          conversationId,
          senderUserId: viewer.id,
          senderRole: role,
          senderName: viewer.displayName,
          body: masked?.masked ?? "[Image]",
          flags: { masked: Boolean(masked?.flags.length), reason: masked?.flags ?? [] },
          kind: "user",
          ...(attachments.length ? { attachments } : {}),
          proposalId: null,
          createdAt: ts,
        };
        thread.messages.push(result);
        if (isFirstClientMessage && thread.applicationId) {
          const application = db.applications.find((item) => item.id === thread.applicationId);
          if (application && ["submitted", "shortlisted"].includes(application.status)) {
            application.status = "in_negotiation";
            application.updatedAt = ts;
          }
        }
        thread.updatedAt = ts;
        thread.lastReadAt = { ...thread.lastReadAt, [viewer.id]: ts };
        const preview = result.body;
        // Collapse repeated unread message notifications for the same thread.
        const existing = db.notifications.find((n) => n.userId === other && n.path === `/messages/${conversationId}` && n.kind === "message" && !n.read);
        if (existing) {
          existing.detail = preview.slice(0, 120);
          existing.createdAt = ts;
        } else {
          notify(db, other, "message", `New message from ${viewer.displayName}`, preview.slice(0, 120), `/messages/${conversationId}`);
        }
        return result;
      });
    },

    async listConversations() {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Please sign in to continue.");
      return db.conversations
        .filter((thread) => participantRole(thread, viewer.id))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((thread): ChatConversationListItem => {
          const otherId = otherParticipant(thread, viewer.id);
          const other = db.users.find((user) => user.id === otherId);
          const last = thread.messages.at(-1);
          return {
            id: thread.id,
            context: { type: thread.bookingId ? "booking" : thread.inquiry ? "inquiry" : "gig", refId: thread.bookingId ?? thread.gigId ?? thread.id },
            subject: thread.subject,
            lastMessagePreview: last?.body ?? "",
            lastMessageAt: last?.createdAt ?? null,
            unreadCount: thread.messages.filter((message) =>
              message.senderUserId !== viewer.id
              && (!thread.lastReadAt[viewer.id] || message.createdAt > thread.lastReadAt[viewer.id]),
            ).length,
            otherParticipant: { id: otherId, name: other?.displayName ?? "Cultgig user", avatarUrl: other?.avatarUrl ?? "" },
            contactsUnlocked: thread.contactsUnlocked === true,
            ...(thread.contactsUnlocked && other?.contactPhone ? { otherContactPhone: other.contactPhone } : {}),
          };
        });
    },

    async getMessages(conversationId, afterCursor, limit = 50) {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Please sign in to continue.");
      const thread = findConversation(db, conversationId, viewer);
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new DomainError("invalid_input", "Choose between 1 and 50 messages.");
      const messages = [...thread.messages].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const cursorIndex = afterCursor ? messages.findIndex((message) => message.id === afterCursor) : -1;
      const page = afterCursor
        ? cursorIndex >= 0 ? messages.slice(cursorIndex + 1, cursorIndex + 1 + limit) : []
        : messages.slice(-limit);
      return { items: page, nextCursor: page.at(-1)?.id ?? afterCursor ?? null } satisfies ChatMessagePage;
    },

    async blockConversation(conversationId) {
      mutate((db, viewer) => {
        const thread = findConversation(db, conversationId, viewer);
        const other = otherParticipant(thread, viewer.id);
        const settings = db.settings.find((entry) => entry.userId === viewer.id);
        if (settings && !settings.blockedUserIds.includes(other)) settings.blockedUserIds.push(other);
      });
    },

    async markConversationRead(conversationId) {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) return;
      const thread = db.conversations.find((c) => c.id === conversationId);
      if (!thread || !participantRole(thread, viewer.id)) return;
      thread.lastReadAt = { ...thread.lastReadAt, [viewer.id]: now() };
      db.notifications.forEach((n) => {
        if (n.userId === viewer.id && n.path === `/messages/${conversationId}`) n.read = true;
      });
      save(db);
      emit();
    },

    async sendProposal(conversationId, draft) {
      mutate((db, viewer) => {
        const thread = findConversation(db, conversationId, viewer);
        const actor = actorFor(thread, viewer);
        const { proposals, created, superseded } = createProposal({ thread, actor, draft, id: id("prop"), now: now(), today: today() });
        thread.proposals = proposals;
        const kind = superseded ? "counter-offer" : "offer";
        systemMessage(thread, `${viewer.displayName} sent Proposal v${created.version} (${formatPaise(created.amountPaise)})${superseded ? ` as a counter-offer to v${superseded.version}` : ""}.`, created.id);
        if (thread.applicationId) {
          const app = db.applications.find((a) => a.id === thread.applicationId);
          if (app && (app.status === "submitted" || app.status === "shortlisted")) app.status = "in_negotiation";
        }
        notify(
          db,
          otherParticipant(thread, viewer.id),
          superseded ? "counter_offer" : "proposal",
          `${viewer.displayName} sent a ${kind}: Proposal v${created.version}`,
          `${formatPaise(created.amountPaise)} · ${thread.subject}`,
          `/messages/${thread.id}`,
        );
        audit(db, viewer.id, "proposal.created", "proposal", created.id, `v${created.version} ${created.amountPaise}`);
      });
    },

    async respondToProposal(conversationId, proposalId, expectedVersion, response, reason) {
      return mutate((db, viewer) => {
        const thread = findConversation(db, conversationId, viewer);
        const actor = actorFor(thread, viewer);
        const ts = now();
        // respondRule enforces: exact current version, not own offer, not expired, not already accepted.
        const { proposals, target } = respondRule({ thread, actor, proposalId, expectedVersion, response, now: ts, today: today() });
        thread.proposals = proposals;
        const other = otherParticipant(thread, viewer.id);

        if (response === "reject") {
          systemMessage(thread, `${viewer.displayName} declined Proposal v${target.version}.${reason?.trim() ? ` ${maskPreBookingMessage(reason.trim()).body}` : ""} Either side can send a new offer.`, target.id);
          notify(db, other, "offer_rejected", `Proposal v${target.version} was declined`, thread.subject, `/messages/${thread.id}`);
          audit(db, viewer.id, "proposal.rejected", "proposal", target.id);
          return null;
        }

        // Atomic acceptance: proposal → accepted, booking created, application/gig updated, in one write.
        if (thread.bookingId || db.bookings.some((b) => b.conversationId === thread.id)) {
          throw new DomainError("already_accepted", "A booking already exists for this conversation.");
        }
        const booking: BookingRecord = {
          id: id("booking"),
          isSample: false,
          conversationId: thread.id,
          gigId: thread.gigId,
          title: thread.subject,
          clientUserId: thread.clientUserId,
          clientName: thread.clientName,
          artistUserId: thread.artistUserId,
          artistProfileId: thread.artistProfileId,
          artistName: thread.artistName,
          artistSlug: thread.artistSlug,
          acceptedProposalId: target.id,
          acceptedProposalVersion: target.version,
          grossAmountPaise: target.amountPaise,
          // Platform fee policy is not finalised; the backend computes it, never the browser.
          platformFeePaise: 0,
          artistSharePaise: target.amountPaise,
          currency: "INR",
          eventDate: target.eventDate,
          city: thread.city,
          duration: target.duration,
          deliverables: target.deliverables,
          inclusions: target.inclusions,
          exclusions: target.exclusions,
          cancellationTerms: target.cancellationTerms,
          status: "awaiting_payment",
          paymentStatus: "provider_unavailable",
          cancellationReason: null,
          timeline: [
            { id: id("tl"), status: "offer_accepted", actorUserId: viewer.id, actorName: viewer.displayName, note: `Accepted Proposal v${target.version} (${formatPaise(target.amountPaise)}).`, createdAt: ts },
            { id: id("tl"), status: "awaiting_payment", actorUserId: null, actorName: "Cultgig", note: "Booking created. Online payment isn't available yet.", createdAt: ts },
          ],
          createdAt: ts,
          updatedAt: ts,
        };
        db.bookings.push(booking);
        thread.bookingId = booking.id;
        systemMessage(thread, `${viewer.displayName} accepted Proposal v${target.version} (${formatPaise(target.amountPaise)}). A booking was created.`, target.id);

        if (thread.applicationId) {
          const app = db.applications.find((a) => a.id === thread.applicationId);
          if (app && app.status !== "accepted") {
            app.status = "accepted";
            app.updatedAt = ts;
          }
          const gig = thread.gigId ? db.gigs.find((g) => g.id === thread.gigId) : undefined;
          if (gig && gig.status === "open") {
            const accepted = db.applications.filter((a) => a.gigId === gig.id && a.status === "accepted").length;
            if (accepted >= gig.artistsNeeded) gig.status = "filled";
          }
        }
        notify(db, other, "offer_accepted", `Proposal v${target.version} accepted`, `${thread.subject} · ${formatPaise(target.amountPaise)}`, `/bookings/${booking.id}`);
        audit(db, viewer.id, "proposal.accepted", "proposal", target.id, `booking ${booking.id}`);
        return booking.id;
      });
    },

    async withdrawProposal(conversationId, proposalId) {
      mutate((db, viewer) => {
        const thread = findConversation(db, conversationId, viewer);
        const actor = actorFor(thread, viewer);
        const { proposals, target } = withdrawRule({ thread, actor, proposalId, now: now() });
        thread.proposals = proposals;
        systemMessage(thread, `${viewer.displayName} withdrew Proposal v${target.version}.`, target.id);
        notify(db, otherParticipant(thread, viewer.id), "proposal", `Proposal v${target.version} withdrawn`, thread.subject, `/messages/${thread.id}`);
      });
    },

    /* Bookings ----------------------------------------------------- */

    async listMyBookings(filters = {}) {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Sign in to view your bookings.");
      const mine = db.bookings.filter((b) => {
        const role = bookingRoleFor(b, viewer.id);
        return role !== null && (!filters.role || filters.role === role);
      });
      const counts: Partial<Record<BookingLifecycleStatus, number>> = {};
      for (const booking of mine) counts[booking.status] = (counts[booking.status] ?? 0) + 1;
      const statuses = filters.status === undefined ? [] : [filters.status].flat();
      const newestFirst = !filters.month && statuses.length > 0 && statuses.every((status) => status === "completed" || status === "cancelled");
      const matching = mine
        .filter((b) => (!statuses.length || statuses.includes(b.status)) && (!filters.month || b.eventDate.startsWith(filters.month)))
        .sort((a, b) => (a.eventDate.localeCompare(b.eventDate) || a.id.localeCompare(b.id)) * (newestFirst ? -1 : 1));
      const start = filters.cursor ? matching.findIndex((b) => b.id === filters.cursor) + 1 : 0;
      const page = matching.slice(start, start + 20);
      return {
        items: page.map((b) => bookingItem(b, viewer)),
        nextCursor: matching.length > start + 20 ? page.at(-1)?.id ?? null : null,
        counts,
      };
    },

    async getBooking(bookingId) {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Sign in to view this booking.");
      const booking = findBooking(db, bookingId, viewer);
      const role = bookingRoleFor(booking, viewer.id)!;
      const thread = db.conversations.find((c) => c.id === booking.conversationId);
      const other = db.users.find((u) => u.id === (role === "artist" ? booking.clientUserId : booking.artistUserId));
      const item = bookingItem(booking, viewer);
      return {
        ...item,
        conversationId: thread?.id ?? null,
        artistSlug: booking.artistSlug,
        money: {
          agreedPaise: booking.grossAmountPaise,
          feePaise: role === "client" ? booking.platformFeePaise : booking.grossAmountPaise - booking.artistSharePaise,
          netPaise: item.amountPaise,
        },
        offerVersion: booking.acceptedProposalVersion,
        duration: booking.duration,
        deliverables: booking.deliverables,
        inclusions: booking.inclusions,
        exclusions: booking.exclusions,
        cancellationTerms: booking.cancellationTerms,
        cancellationReason: booking.cancellationReason,
        timeline: booking.timeline,
        contact: canRevealContacts(booking.status, thread?.contactsUnlocked === true) && other
          ? { email: other.email, phone: other.contactPhone || null }
          : null,
        problemReported: db.reports.some((r) => r.reporterUserId === viewer.id && r.targetType === "booking" && r.targetId === booking.id && r.status === "open"),
        actions: bookingActions(
          { status: booking.status, eventDate: booking.eventDate, eventStartsAt: null },
          role,
          clock(),
          { enforceEventTiming: false },
        ),
      };
    },

    async markEventStarted(bookingId) {
      mutate((db, viewer) => {
        const booking = findBooking(db, bookingId, viewer);
        if (bookingRoleFor(booking, viewer.id) !== "artist") throw new DomainError("forbidden", "Only the artist can mark the event started.");
        if (booking.status !== "in_progress") moveBooking(db, booking, viewer, "in_progress");
      });
    },

    async markEventCompleted(bookingId) {
      mutate((db, viewer) => {
        const booking = findBooking(db, bookingId, viewer);
        if (bookingRoleFor(booking, viewer.id) !== "artist") throw new DomainError("forbidden", "Only the artist can mark the event completed.");
        if (booking.status === "completion_pending") return;
        if (booking.status === "confirmed") moveBooking(db, booking, viewer, "in_progress");
        moveBooking(db, booking, viewer, "completion_pending");
      });
    },

    async reportProblem(bookingId, reason) {
      return mutate((db, viewer) => fileProblem(db, findBooking(db, bookingId, viewer), viewer, reason));
    },

    // The demo takes no money, so a cancellation never has anything to refund.
    async cancelBooking(bookingId, reason) {
      return mutate((db, viewer) => {
        const booking = findBooking(db, bookingId, viewer);
        const strike = bookingRoleFor(booking, viewer.id) === "artist";
        if (booking.status !== "cancelled") {
          if (clean(reason, 500).length < 5) throw new DomainError("invalid_input", "Give a reason in 5 to 500 characters.");
          moveBooking(db, booking, viewer, "cancelled", reason);
        }
        return { status: "cancelled" as const, refundPaise: 0, strike, profilePaused: false };
      });
    },

    async openDispute({ bookingId, reason, details }) {
      return mutate((db, viewer) => {
        const booking = findBooking(db, bookingId, viewer);
        if (booking.status !== "disputed") {
          moveBooking(db, booking, viewer, "disputed", reason);
          fileDemoReport(db, booking, viewer, details);
        }
        return { status: "disputed" as const };
      });
    },

    async respondToDispute({ bookingId, details }) {
      return mutate((db, viewer) => {
        const booking = findBooking(db, bookingId, viewer);
        if (booking.status !== "disputed") throw new DomainError("invalid_transition", "There is no open dispute on this booking.");
        fileDemoReport(db, booking, viewer, details);
        return { added: true as const };
      });
    },

    async transitionBooking(bookingId, to, reason) {
      mutate((db, viewer) => {
        const booking = findBooking(db, bookingId, viewer);
        if (to === "disputed") {
          assertTransition(booking, to, bookingRoleFor(booking, viewer.id)!, reason);
          fileProblem(db, booking, viewer, reason ?? "");
          return;
        }
        moveBooking(db, booking, viewer, to, reason);
      });
    },

    async confirmCompletion(bookingId) {
      mutate((db, viewer) => {
        const booking = findBooking(db, bookingId, viewer);
        if (bookingRoleFor(booking, viewer.id) !== "client") {
          throw new DomainError("forbidden", "Only the client can confirm completion.");
        }
        moveBooking(db, booking, viewer, "completed");
      });
    },

    async previewCancellation(bookingId): Promise<BookingCancellationPreview> {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Sign in to preview this refund.");
      const booking = findBooking(db, bookingId, viewer);
      if (bookingRoleFor(booking, viewer.id) !== "client") {
        throw new DomainError("forbidden", "Only the client can preview this refund.");
      }
      const nowDate = new Date(now());
      const eventStartsAt = istDateTimeToDate(booking.eventDate, "18:00");
      assertCanCancel({ status: booking.status, eventStartsAt }, nowDate);
      const fees = computeBookingFees(Math.max(0, booking.grossAmountPaise - booking.platformFeePaise));
      const decision = computeRefund({ cancelledBy: "client", eventStartsAt, now: nowDate, fees });
      const timeLeft = eventStartsAt.valueOf() - nowDate.valueOf();
      const band = decision.agreedRefundPaise === fees.agreedPaise
        ? "full"
        : decision.agreedRefundPaise > 0 ? "half" : "none";
      return {
        refundPaise: 0,
        band,
        daysBeforeEvent: Math.max(0, Math.floor(timeLeft / (24 * 60 * 60 * 1_000))),
        requiresTypedConfirmation: timeLeft < 7 * 24 * 60 * 60 * 1_000,
        paymentCollected: false,
        needsManualReview: false,
      };
    },

    async confirmBookingWithoutPayment(bookingId) {
      mutate((db, viewer) => {
        const booking = findBooking(db, bookingId, viewer);
        if (booking.clientUserId !== viewer.id) throw new DomainError("forbidden", "Only the client can confirm this booking.");
        const actor: BookingActor = "demo";
        assertTransition(booking, "confirmed", actor);
        const ts = now();
        booking.status = "confirmed";
        booking.paymentStatus = "not_collected_demo";
        booking.updatedAt = ts;
        booking.timeline.push({ id: id("tl"), status: "confirmed", actorUserId: viewer.id, actorName: viewer.displayName, note: "Confirmed in demo mode. No payment was collected.", createdAt: ts });
        const thread = db.conversations.find((c) => c.id === booking.conversationId);
        if (thread) {
          thread.contactsUnlocked = true;
          systemMessage(thread, `${viewer.displayName} confirmed the booking in demo mode. No payment was collected. Contact details are now unlocked.`);
        }
        notify(db, booking.artistUserId, "booking", "Booking confirmed (demo, unpaid)", booking.title, `/bookings/${booking.id}`);
        audit(db, viewer.id, "booking.confirmed_demo", "booking", booking.id);
      });
    },

    async createPaymentOrder() {
      throw new DomainError(
        "not_configured",
        "Online payment isn't available yet. Cultgig will enable checkout after a marketplace payment provider approves the account.",
      );
    },

    async getPaymentReceipt() {
      throw new DomainError("not_found", "No payment has been received for this booking yet.");
    },

    // The demo takes no money, so there is never anything to pay out.
    async getEarningsSummary() {
      requireViewer(load());
      return { thisMonthPaise: 0, heldPaise: 0, processingPaise: 0, paidPaise: 0, lifetimePaise: 0, since: clock().toISOString() };
    },

    async listEarnings() {
      requireViewer(load());
      return { items: [], nextCursor: null };
    },

    async getCommissionStatement() {
      throw new DomainError("not_found", "Statement not found.");
    },

    async getPayoutSettings() {
      return demoPayoutSettings(requireViewer(load()).id);
    },

    /** Keeps only the masked label: real payout details don't belong in browser storage. */
    async savePayoutMethod(input) {
      const viewer = requireViewer(load());
      const method = normalisePayoutMethod(input);
      store.write(`cultgig-demo-payout:${viewer.id}`, { kind: method.kind, masked: maskPayoutMethod(method), updatedAt: clock().toISOString() });
      return demoPayoutSettings(viewer.id);
    },

    async startPayoutSetup() {
      throw new DomainError("not_configured", "The demo can't start payout set-up.");
    },

    async verifyPayment() {
      throw new DomainError("not_configured", "The demo never takes payments, so there's nothing to check.");
    },

    /* Notifications ------------------------------------------------ */

    async markNotificationRead(notificationId) {
      mutate((db, viewer) => {
        const n = db.notifications.find((x) => x.id === notificationId && x.userId === viewer.id);
        if (n) n.read = true;
      });
    },

    async markAllRead() {
      mutate((db, viewer) => {
        db.notifications.forEach((notification) => {
          if (notification.userId === viewer.id) notification.read = true;
        });
      });
    },

    async markAllNotificationsRead() {
      mutate((db, viewer) => {
        db.notifications.forEach((n) => {
          if (n.userId === viewer.id) n.read = true;
        });
      });
    },

    async listNotifications() {
      return this.snapshot().then((snapshot) => snapshot.notifications);
    },

    async getEmailQuota() {
      return { day: istDateOnly(new Date(now())), count: 0, limit: 90 };
    },

    /* Trust & safety ---------------------------------------------- */

    async submitReview(bookingId, rating, text) {
      return mutate((db, viewer) => {
        const booking = findBooking(db, bookingId, viewer);
        if (booking.clientUserId !== viewer.id) throw new DomainError("forbidden", "Only the client on this booking can review the artist.");
        if (booking.status !== "completed") throw new DomainError("invalid_transition", "You can review once the booking is completed.");
        if (db.reviews.some((r) => r.bookingId === bookingId)) {
          throw new DomainError("duplicate", "You've already reviewed this booking.");
        }
        assertRating(rating);
        const safe = publicReviewText(text, REVIEW_TEXT_MAX);
        const parts = viewer.displayName.trim().split(/\s+/);
        const reviewId = id("review");
        db.reviews.unshift({
          id: reviewId,
          bookingId,
          reviewerUserId: viewer.id,
          reviewerName: parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0],
          artistProfileId: booking.artistProfileId,
          ratings: { overall: rating, professionalism: rating, communication: rating, quality: rating, punctuality: rating },
          text: safe.text,
          status: "published",
          isSample: false,
          createdAt: now(),
        });
        notify(db, booking.artistUserId, "review", "New review", `A client rated you ${rating} out of 5.`, "/artist/reviews");
        return { reviewId, masked: safe.masked };
      });
    },

    async listMyReviews(cursor) {
      const db = load();
      const viewer = viewerFrom(db);
      const profile = viewer ? db.artistProfiles.find((a) => a.ownerUserId === viewer.id) : undefined;
      if (!profile) throw new DomainError("forbidden", "Switch to your artist account to see reviews.");
      const mine = db.reviews
        .filter((r) => r.artistProfileId === profile.id && r.status !== "removed")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      const rest = cursor
        ? mine.filter((r) => r.createdAt < cursor.createdAt || (r.createdAt === cursor.createdAt && r.id < cursor.id))
        : mine;
      const page = rest.slice(0, REVIEW_PAGE_SIZE);
      const last = page.at(-1);
      return {
        ratingAvg: mine.length ? mine.reduce((sum, r) => sum + r.ratings.overall, 0) / mine.length : 0,
        ratingCount: mine.length,
        items: page.map(demoMyReview),
        nextCursor: rest.length > page.length && last ? { createdAt: last.createdAt, id: last.id } : null,
      };
    },

    async listMyClientReviews(cursor) {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer?.roles.includes("client")) throw new DomainError("forbidden", "Switch to your client account to see your reviews.");
      const mine = db.reviews
        .filter((review) => review.reviewerUserId === viewer.id && review.status !== "removed")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
      const rest = cursor
        ? mine.filter((review) => review.createdAt < cursor.createdAt || (review.createdAt === cursor.createdAt && review.id < cursor.id))
        : mine;
      const page = rest.slice(0, REVIEW_PAGE_SIZE);
      const items: ClientReview[] = page.map((review) => {
        const artist = db.artistProfiles.find((profile) => profile.id === review.artistProfileId);
        return {
          id: review.id,
          bookingId: review.bookingId,
          artistName: artist?.displayName ?? "Artist",
          artistSlug: artist?.slug ?? "",
          rating: review.ratings.overall,
          text: review.text,
          reply: review.reply ?? "",
          repliedAt: review.repliedAt ?? null,
          createdAt: review.createdAt,
        };
      });
      const last = page.at(-1);
      const result: ClientReviewPage = {
        items,
        nextCursor: rest.length > page.length && last ? { createdAt: last.createdAt, id: last.id } : null,
      };
      return result;
    },

    async replyToReview(reviewId, text) {
      return mutate((db, viewer) => {
        const review = ownDemoReview(db, reviewId, viewer);
        const safe = publicReviewText(text, REPLY_TEXT_MAX);
        if (!safe.text) throw new DomainError("invalid_input", "Write your reply first.");
        const at = now();
        if (!canWriteReply(review.repliedAt ? new Date(review.repliedAt) : null, new Date(at))) {
          throw new DomainError("invalid_transition", "A reply can only be edited for 24 hours after you post it.");
        }
        review.reply = safe.text;
        review.repliedAt ??= at;
        return demoMyReview(review);
      });
    },

    async reportReview(reviewId, reason) {
      mutate((db, viewer) => {
        const review = ownDemoReview(db, reviewId, viewer);
        if (reason.trim().length < 5) throw new DomainError("invalid_input", `Say what's wrong in 5 to ${REPORT_REASON_MAX} characters.`);
        if (review.status === "reported") return;
        review.status = "reported";
        db.reports.unshift({ id: id("report"), reporterUserId: viewer.id, targetType: "review", targetId: reviewId, reason: "Review reported by artist", details: clean(reason, REPORT_REASON_MAX), status: "open", createdAt: now() });
        audit(db, viewer.id, "report.created", "review", reviewId);
      });
    },

    async report({ targetType, targetId, reason, details }) {
      mutate((db, viewer) => {
        if (!reason.trim()) throw new DomainError("invalid_input", "Choose a reason for the report.");
        if (targetType === "review") {
          const review = db.reviews.find((item) => item.id === targetId && item.status !== "removed");
          const canReportReview = review && (
            review.reviewerUserId !== viewer.id
            || (review.reply?.trim() && review.artistProfileId !== db.artistProfiles.find((artist) => artist.ownerUserId === viewer.id)?.id)
          );
          if (!canReportReview) throw new DomainError("not_found", "We couldn't find what you're trying to report.");
        }
        db.reports.unshift({ id: id("report"), reporterUserId: viewer.id, targetType, targetId, reason: clean(reason, 120), details: clean(details, 2000), status: "open", createdAt: now() });
        if (targetType === "review") {
          const review = db.reviews.find((r) => r.id === targetId);
          if (review && review.reviewerUserId !== viewer.id && review.status === "published") review.status = "reported";
        }
        audit(db, viewer.id, "report.created", targetType, targetId, reason);
      });
    },

    async getFirstBookingGuide() {
      const viewer = requireViewer(load());
      return { show: !store.read<boolean>(`cultgig-demo-guide:${viewer.id}`) };
    },

    async dismissFirstBookingGuide() {
      const viewer = requireViewer(load());
      store.write(`cultgig-demo-guide:${viewer.id}`, true);
      return { show: false };
    },

    async blockUser(userId) {
      mutate((db, viewer) => {
        if (userId === viewer.id) throw new DomainError("invalid_input", "You can't block yourself.");
        const s = db.settings.find((x) => x.userId === viewer.id);
        if (s && !s.blockedUserIds.includes(userId)) s.blockedUserIds.push(userId);
        audit(db, viewer.id, "user.blocked", "user", userId);
      });
    },

    async createSupportTicket(input) {
      const db = load();
      const viewer = viewerFrom(db);
      if (!viewer) throw new DomainError("unauthenticated", "Please sign in to continue.");
      const subject = input.subject.trim();
      const message = input.message.trim();
      if (subject.length < 5 || subject.length > 120) throw new DomainError("invalid_input", "Add a subject of 5 to 120 characters.");
      if (message.length < 20 || message.length > 2000) throw new DomainError("invalid_input", "Describe the problem in 20 to 2,000 characters.");
      if (!(SUPPORT_CATEGORIES as readonly string[]).includes(input.category)) throw new DomainError("invalid_input", "Choose what this is about.");
      if (input.bookingId && !db.bookings.some((b) => b.id === input.bookingId && (b.clientUserId === viewer.id || b.artistUserId === viewer.id))) {
        throw new DomainError("not_found", "We couldn't find that booking on your account.");
      }
      const today = istDateOnly(new Date());
      if (db.supportTickets.filter((t) => t.userId === viewer.id && istDateOnly(new Date(t.createdAt)) === today).length >= 5) {
        throw new DomainError("rate_limited", "You can send 5 support requests a day. Try again tomorrow.");
      }
      const maskedMessage = maskPreBookingMessage(message);
      const maskedSubject = maskPreBookingMessage(subject);
      const created = {
        id: `CG-${id("t").slice(-6).toUpperCase()}`,
        userId: viewer.id,
        role: viewer.activeRole,
        subject: maskedSubject.body.slice(0, 120),
        category: input.category,
        message: maskedMessage.body,
        bookingId: input.bookingId ?? null,
        masked: maskedMessage.masked || maskedSubject.masked,
        status: "open" as const,
        createdAt: now(),
      };
      db.supportTickets.unshift(created);
      save(db);
      emit();
      const { userId: _u, role: _r, message: _m, bookingId: _b, ...ticket } = created;
      return ticket;
    },
  };

  const media: Backend["media"] = {
    async upload(file, purpose, onProgress) {
      const kind = validateMediaFile(file, purpose);
      let blob: Blob = file;
      if (kind === "image") {
        blob = await compressImage(file, purpose);
      }
      const durationSec = kind === "image" ? undefined : await readMediaDuration(file, kind);
      if (durationSec !== undefined) validateDuration(durationSec, purpose, kind);
      onProgress?.(100);
      const url = kind === "image"
        ? await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Unable to read image."));
          reader.onerror = () => reject(new Error("Unable to read image."));
          reader.readAsDataURL(blob);
        })
        : URL.createObjectURL(blob);
      const uploaded = {
        publicId: `demo/${id("media")}`,
        url,
        ...(durationSec === undefined ? {} : { durationSec }),
        bytes: blob.size,
      };
      uploadedMediaByPublicId.set(uploaded.publicId, uploaded);
      return uploaded;
    },
  };

  return { admin: createDemoAdmin(), auth, market, media };
}

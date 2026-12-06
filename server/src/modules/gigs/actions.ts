import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import { scoreGigMatch, type GigMatchResult } from "../../../../src/domain/gigs";
import {
  addCalendarDays,
  isDateBookable,
  istDateOnly,
  istDateTimeToDate,
  type AvailabilityRules,
} from "../../../../src/domain/availability";
import { findContactDetails } from "../../../../src/domain/masking";
import { CLIENT_GIG_CONTACT_MESSAGE, createGigPatchSchema, gigPublishMissingFields } from "../../../../src/domain/gigPosting";
import type { ArtistCardDto } from "../../../../src/domain/artistSearch";
import type { CategorySlug, EventGig, GigStatus } from "../../../../src/types/marketplace";
import { toCard } from "../search/artistSearch";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  ApplicationModel,
  ArtistProfileModel,
  AvailabilityRuleModel,
  BlockedDateModel,
  BookingModel,
  ConversationModel,
  GigModel,
  MessageModel,
  PortfolioItemModel,
  SavedGigModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { getClientOnboarding } from "../onboarding/clientOnboarding";
import { notify, queueDailyGigMatchDigests } from "../notifications";

const LIVE_BOOKING_STATUSES = ["awaiting_payment", "confirmed", "in_progress", "completion_pending"] as const;
const DEFAULT_WEEKLY = Array.from({ length: 7 }, (_, day) => ({ day, available: day >= 1 && day <= 5 }));
const PAGE_SIZE = 20;

interface GigFilters {
  q?: string;
  category?: string;
  city?: string;
  from?: string;
  to?: string;
  minimumBudgetPaise?: number;
  sort?: "best_match" | "newest" | "closing_soon" | "highest_budget";
  includeApplied?: boolean;
  cursor?: string;
}

interface GigCursor {
  id: string;
  matchScore: number;
  createdAt: string;
  applicationDeadline: string;
  budgetMaxInr: number;
  sort: NonNullable<GigFilters["sort"]>;
}

interface RawGig {
  _id: Types.ObjectId;
  clientId: Types.ObjectId;
  title: string;
  category: string;
  secondaryCategories?: string[];
  description: string;
  city: string;
  venueType: string;
  venueArea?: string;
  eventDate: string;
  startTime: string;
  endTime?: string;
  durationHours: number;
  durationSummary?: string;
  artistsNeeded?: number;
  requirements?: string;
  deliverables?: string;
  specialInstructions?: string;
  references?: string;
  equipmentAndSpaceNotes?: string;
  budgetMode?: "fixed" | "range" | "open_to_quotes";
  budgetMinPaise: number;
  budgetMaxPaise: number;
  travelCovered?: boolean;
  experiencePreference?: string;
  locationPreference?: string;
  workingMode?: "on_site" | "remote";
  expiresAt: Date;
  createdAt: Date;
  status: "open" | "draft" | "paused" | "filled" | "closed";
}

function decodeCursor(cursor: string | undefined): GigCursor | null {
  if (!cursor) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object"
      || !("id" in parsed) || typeof parsed.id !== "string" || !Types.ObjectId.isValid(parsed.id)
      || !("matchScore" in parsed) || typeof parsed.matchScore !== "number"
      || !("createdAt" in parsed) || typeof parsed.createdAt !== "string"
      || !("applicationDeadline" in parsed) || typeof parsed.applicationDeadline !== "string"
      || !("budgetMaxInr" in parsed) || typeof parsed.budgetMaxInr !== "number"
      || !("sort" in parsed) || !["best_match", "newest", "closing_soon", "highest_budget"].includes(String(parsed.sort))) {
      throw new Error("Invalid cursor");
    }
    return {
      id: parsed.id,
      matchScore: parsed.matchScore,
      createdAt: parsed.createdAt,
      applicationDeadline: parsed.applicationDeadline,
      budgetMaxInr: parsed.budgetMaxInr,
      sort: parsed.sort as GigCursor["sort"],
    };
  } catch {
    throw new DomainError("invalid_input", "This gig list cursor is invalid. Refresh the list and try again.");
  }
}

function encodeCursor(gig: Omit<GigCursor, "sort">, sort: GigCursor["sort"]): string {
  return Buffer.from(JSON.stringify({
    id: gig.id,
    matchScore: gig.matchScore,
    createdAt: gig.createdAt,
    applicationDeadline: gig.applicationDeadline,
    budgetMaxInr: gig.budgetMaxInr,
    sort,
  }), "utf8").toString("base64url");
}

function endTime(startTime: string, durationHours: number): string {
  const [hours, minutes] = startTime.split(":").map(Number);
  const total = (hours * 60 + minutes + durationHours * 60) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(Math.floor(total % 60)).padStart(2, "0")}`;
}

function toPublicGig(
  gig: {
    _id: Types.ObjectId;
    clientId: Types.ObjectId;
    title: string;
    category: string;
    secondaryCategories?: string[];
    description: string;
    city: string;
    venueType: string;
    venueArea?: string;
    eventDate: string;
    startTime: string;
    endTime?: string;
    durationHours: number;
    durationSummary?: string;
    artistsNeeded?: number;
    requirements?: string;
    deliverables?: string;
    specialInstructions?: string;
    references?: string;
    equipmentAndSpaceNotes?: string;
    budgetMode?: "fixed" | "range" | "open_to_quotes";
    budgetMinPaise: number;
    budgetMaxPaise: number;
    travelCovered?: boolean;
    experiencePreference?: string;
    locationPreference?: string;
    workingMode?: "on_site" | "remote";
    expiresAt: Date;
    createdAt: Date;
    status: "open" | "draft" | "paused" | "filled" | "closed";
  },
  clientName: string,
  clientGigCount: number,
  match: GigMatchResult,
  saved: boolean,
  applied: boolean,
) {
  const duration = gig.durationHours;
  return {
    id: String(gig._id),
    isSample: false as const,
    title: gig.title,
    category: gig.category as CategorySlug,
    secondaryCategories: (gig.secondaryCategories ?? []) as CategorySlug[],
    eventType: gig.venueType,
    description: gig.description,
    eventDate: gig.eventDate,
    startTime: gig.startTime,
    endTime: gig.endTime || endTime(gig.startTime, duration),
    city: gig.city,
    urgent: gig.eventDate <= addCalendarDays(istDateOnly(new Date()), 7),
    venueArea: gig.venueArea ?? "",
    workingMode: gig.workingMode ?? (gig.venueType === "remote" ? "remote" : "on_site"),
    artistsNeeded: gig.artistsNeeded ?? 1,
    durationSummary: gig.durationSummary || `${duration} hours`,
    requirements: gig.requirements ?? "",
    deliverables: gig.deliverables ?? "",
    specialInstructions: gig.specialInstructions ?? "",
    references: gig.references ?? "",
    equipmentAndSpaceNotes: gig.equipmentAndSpaceNotes ?? "",
    budgetMode: gig.budgetMode ?? (gig.budgetMinPaise === gig.budgetMaxPaise ? "fixed" : "range"),
    budgetMinInr: gig.budgetMinPaise / 100,
    budgetMaxInr: gig.budgetMaxPaise / 100,
    travelCovered: gig.travelCovered ?? false,
    applicationDeadline: gig.expiresAt.toISOString(),
    experiencePreference: gig.experiencePreference ?? "",
    locationPreference: gig.locationPreference ?? "",
    status: "open" as const,
    createdAt: gig.createdAt.toISOString(),
    updatedAt: gig.createdAt.toISOString(),
    clientDisplayName: clientName.split(/\s+/)[0] ?? "Client",
    clientGigCount,
    matchScore: match.score,
    matchReasons: match.reasons,
    saved,
    applied,
    dateBookable: match.dateBookable,
    ...(!match.dateBookable ? { dateConflictReason: match.reasons.at(-1) } : {}),
  };
}

async function loadArtistContext(user: AuthenticatedUser) {
  const profile = await ArtistProfileModel.findOne({ userId: new Types.ObjectId(user.id) }).lean().exec();
  if (!profile) throw new DomainError("not_found", "Your artist profile could not be found.");
  const [availability, blockedDates] = await Promise.all([
    AvailabilityRuleModel.findOne({ artistId: profile._id }).select("weekly leadTimeDays maxBookingsPerDay").lean().exec(),
    BlockedDateModel.find({ artistId: profile._id }).select("date reason").lean().exec(),
  ]);
  const rules: AvailabilityRules & { maxBookingsPerDay: number } = {
    weekly: availability?.weekly?.length ? availability.weekly : DEFAULT_WEEKLY,
    leadTimeDays: availability?.leadTimeDays ?? 0,
    maxBookingsPerDay: availability?.maxBookingsPerDay ?? 1,
  };
  return { profile, rules, blockedDates };
}

async function projectGigs(
  gigs: RawGig[],
  user: AuthenticatedUser,
  profile: Awaited<ReturnType<typeof loadArtistContext>>["profile"],
  rules: Awaited<ReturnType<typeof loadArtistContext>>["rules"],
  blockedDates: Awaited<ReturnType<typeof loadArtistContext>>["blockedDates"],
) {
  if (!gigs.length) return [];
  const gigIds = gigs.map((gig) => gig._id);
  const clientIds = [...new Map(gigs.map((gig) => [String(gig.clientId), gig.clientId])).values()];
  const dates = [...new Set(gigs.map((gig) => gig.eventDate))];
  const [clients, counts, savedDocs, applications, bookings] = await Promise.all([
    UserModel.find({ _id: trusted({ $in: clientIds }), status: "active" }).select("_id name").lean().exec(),
    GigModel.aggregate<{ _id: Types.ObjectId; count: number }>([
      { $match: { clientId: { $in: clientIds } } },
      { $group: { _id: "$clientId", count: { $sum: 1 } } },
    ]),
    SavedGigModel.find({ artistId: profile._id, gigId: trusted({ $in: gigIds }) }).select("gigId").lean().exec(),
    ApplicationModel.find({ artistId: profile._id, gigId: trusted({ $in: gigIds }) })
      .select("gigId")
      .lean()
      .exec(),
    BookingModel.aggregate<{ _id: string; count: number }>([
      { $match: { artistId: new Types.ObjectId(user.id), eventDate: { $in: dates }, status: { $in: LIVE_BOOKING_STATUSES } } },
      { $group: { _id: "$eventDate", count: { $sum: 1 } } },
    ]),
  ]);
  const clientById = new Map(clients.map((client) => [String(client._id), client.name]));
  const clientCountById = new Map(counts.map((client) => [String(client._id), client.count]));
  const savedIds = new Set(savedDocs.map((saved) => String(saved.gigId)));
  const appliedIds = new Set(applications.map((application) => String(application.gigId)));
  const bookingCountByDate = new Map(bookings.map((booking) => [booking._id, booking.count]));
  const blockedByDate = blockedDates.reduce((all, block) => {
    const values = all.get(block.date) ?? [];
    values.push({ date: block.date, reason: block.reason });
    all.set(block.date, values);
    return all;
  }, new Map<string, { date: string; reason: "manual" | "booking" | "hold" }[]>());
  return gigs.flatMap((gig) => {
    const clientName = clientById.get(String(gig.clientId));
    if (!clientName) return [];
    const bookable = isDateBookable({
      date: gig.eventDate,
      now: new Date(),
      rules,
      blockedDates: blockedByDate.get(gig.eventDate) ?? [],
      confirmedBookingsOnDate: bookingCountByDate.get(gig.eventDate) ?? 0,
    });
    const match = scoreGigMatch({
      category: gig.category,
      city: gig.city,
      eventType: gig.venueType,
      budgetMinPaise: gig.budgetMinPaise,
      budgetMaxPaise: gig.budgetMaxPaise,
    }, {
      primaryCategory: profile.primaryCategory,
      secondaryCategories: profile.secondaryCategories,
      city: profile.city,
      serviceCities: profile.serviceCities,
      quickAnswers: profile.quickAnswers as Record<string, unknown> | undefined,
    }, bookable.ok);
    return [toPublicGig(
      gig,
      clientName,
      clientCountById.get(String(gig.clientId)) ?? 0,
      match,
      savedIds.has(String(gig._id)),
      appliedIds.has(String(gig._id)),
    )];
  });
}

function compareGigs(
  left: { matchScore: number; createdAt: string; applicationDeadline: string; budgetMaxInr: number; id: string },
  right: { matchScore: number; createdAt: string; applicationDeadline: string; budgetMaxInr: number; id: string },
  sort: NonNullable<GigFilters["sort"]>,
): number {
  if (sort === "closing_soon") {
    return left.applicationDeadline.localeCompare(right.applicationDeadline)
      || right.createdAt.localeCompare(left.createdAt)
      || right.id.localeCompare(left.id);
  }
  if (sort === "highest_budget") {
    return right.budgetMaxInr - left.budgetMaxInr
      || right.createdAt.localeCompare(left.createdAt)
      || right.id.localeCompare(left.id);
  }
  if (sort === "newest") {
    return right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id);
  }
  return right.matchScore - left.matchScore
    || right.createdAt.localeCompare(left.createdAt)
    || right.id.localeCompare(left.id);
}

function gigQuery(filters: GigFilters, userId: Types.ObjectId, categories: string[], appliedIds: Types.ObjectId[]) {
  const query: Record<string, unknown> = {
    status: "open",
    expiresAt: trusted({ $gt: new Date() }),
    clientId: trusted({ $ne: userId }),
    category: filters.category ? filters.category : trusted({ $in: categories }),
  };
  if (filters.q) query.$text = trusted({ $search: filters.q });
  if (filters.city) query.city = filters.city;
  if (filters.from || filters.to) {
    query.eventDate = trusted({
      ...(filters.from ? { $gte: filters.from } : {}),
      ...(filters.to ? { $lte: filters.to } : {}),
    });
  }
  if (filters.minimumBudgetPaise !== undefined) query.budgetMaxPaise = trusted({ $gte: filters.minimumBudgetPaise });
  if (!filters.includeApplied && appliedIds.length) query._id = trusted({ $nin: appliedIds });
  return query;
}

export async function listOpenGigs(user: AuthenticatedUser, filters: GigFilters = {}) {
  const { profile, rules, blockedDates } = await loadArtistContext(user);
  const categoryDefaults = [profile.primaryCategory, ...profile.secondaryCategories];
  const applications = await ApplicationModel.find({ artistId: profile._id })
    .select("gigId")
    .lean()
    .exec();
  const appliedObjectIds = applications.map((application) => application.gigId as Types.ObjectId);
  const query = gigQuery(filters, new Types.ObjectId(user.id), categoryDefaults, appliedObjectIds);
  const sort = filters.sort ?? "best_match";
  const cursor = decodeCursor(filters.cursor);
  const gigs = await GigModel.find(query)
    .select("clientId title category secondaryCategories description city venueType venueArea eventDate startTime endTime durationHours durationSummary artistsNeeded requirements deliverables specialInstructions references equipmentAndSpaceNotes budgetMode budgetMinPaise budgetMaxPaise travelCovered experiencePreference locationPreference workingMode expiresAt createdAt status")
    .sort({ createdAt: -1, _id: -1 })
    .lean()
    .exec();
  const projected = await projectGigs(gigs, user, profile, rules, blockedDates);
  const eligible = projected
    .filter((gig) => filters.includeApplied || !gig.applied)
    .sort((left, right) => compareGigs(left, right, sort));
  if (cursor && cursor.sort !== sort) {
    throw new DomainError("invalid_input", "The gig list changed. Refresh the list and try again.");
  }
  const start = cursor
    ? eligible.findIndex((gig) => compareGigs(gig, cursor, sort) > 0)
    : 0;
  const pageStart = start < 0 ? eligible.length : start;
  const page = eligible.slice(pageStart, pageStart + PAGE_SIZE);
  const nextCursor = eligible.length > pageStart + PAGE_SIZE && page.length
    ? encodeCursor(page.at(-1)!, sort)
    : null;
  return { items: page, nextCursor };
}

/** The artist's best matches among the newest open gigs they haven't applied to. */
export async function topGigMatches(user: AuthenticatedUser, count: number) {
  const { profile, rules, blockedDates } = await loadArtistContext(user);
  const applications = await ApplicationModel.find({ artistId: profile._id })
    .select("gigId")
    .sort({ createdAt: -1 })
    .limit(500)
    .lean()
    .exec();
  const query = gigQuery(
    {},
    new Types.ObjectId(user.id),
    [profile.primaryCategory, ...profile.secondaryCategories],
    applications.map((application) => application.gigId as Types.ObjectId),
  );
  const gigs = await GigModel.find(query)
    .select("clientId title category secondaryCategories city venueType eventDate startTime endTime durationHours budgetMinPaise budgetMaxPaise expiresAt createdAt status")
    .sort({ createdAt: -1, _id: -1 })
    .limit(100)
    .lean()
    .exec();
  return (await projectGigs(gigs, user, profile, rules, blockedDates))
    .sort((left, right) => compareGigs(left, right, "best_match"))
    .slice(0, count)
    .map((gig) => ({
      id: gig.id,
      title: gig.title,
      city: gig.city,
      eventDate: gig.eventDate,
      budgetMinPaise: Math.round(gig.budgetMinInr * 100),
      budgetMaxPaise: Math.round(gig.budgetMaxInr * 100),
      matchReasons: gig.matchReasons,
    }));
}

export async function getGig(user: AuthenticatedUser, gigId: string) {
  if (!Types.ObjectId.isValid(gigId)) throw new DomainError("not_found", "This gig isn't available.");
  const gig = await GigModel.findOne({
    _id: new Types.ObjectId(gigId),
    status: "open",
    expiresAt: trusted({ $gt: new Date() }),
    clientId: trusted({ $ne: new Types.ObjectId(user.id) }),
  }).select("clientId title category secondaryCategories description city venueType venueArea eventDate startTime endTime durationHours durationSummary artistsNeeded requirements deliverables specialInstructions references equipmentAndSpaceNotes budgetMode budgetMinPaise budgetMaxPaise travelCovered experiencePreference locationPreference workingMode expiresAt createdAt status").lean().exec();
  if (!gig) throw new DomainError("not_found", "This gig isn't available.");
  const { profile, rules, blockedDates } = await loadArtistContext(user);
  const [projected] = await projectGigs([gig], user, profile, rules, blockedDates);
  if (!projected) throw new DomainError("not_found", "This gig isn't available.");
  return projected;
}

export async function saveGig(user: AuthenticatedUser, gigId: string) {
  const { profile } = await loadArtistContext(user);
  if (!Types.ObjectId.isValid(gigId)) throw new DomainError("not_found", "This gig isn't available.");
  const gig = await GigModel.findOne({
    _id: new Types.ObjectId(gigId),
    status: "open",
    expiresAt: trusted({ $gt: new Date() }),
    clientId: trusted({ $ne: new Types.ObjectId(user.id) }),
  })
    .select("_id")
    .lean()
    .exec();
  if (!gig) throw new DomainError("not_found", "This gig isn't available.");
  if (await SavedGigModel.exists({ artistId: profile._id, gigId: gig._id })) return { saved: true as const };
  const count = await SavedGigModel.countDocuments({ artistId: profile._id }).exec();
  if (count >= 100) throw new DomainError("invalid_input", "You can save up to 100 gigs.");
  try {
    await SavedGigModel.create({ artistId: profile._id, gigId: gig._id });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return { saved: true as const };
    throw error;
  }
  return { saved: true as const };
}

export async function unsaveGig(user: AuthenticatedUser, gigId: string) {
  const { profile } = await loadArtistContext(user);
  if (!Types.ObjectId.isValid(gigId)) return { saved: false as const };
  await SavedGigModel.deleteOne({ artistId: profile._id, gigId: new Types.ObjectId(gigId) }).exec();
  return { saved: false as const };
}

export async function listSavedGigs(user: AuthenticatedUser) {
  const { profile, rules, blockedDates } = await loadArtistContext(user);
  const saved = await SavedGigModel.find({ artistId: profile._id }).sort({ createdAt: -1, _id: -1 }).limit(100).lean().exec();
  if (!saved.length) return [];
  const gigs = await GigModel.find({
    _id: trusted({ $in: saved.map((entry) => entry.gigId) }),
    status: "open",
    expiresAt: trusted({ $gt: new Date() }),
    clientId: trusted({ $ne: new Types.ObjectId(user.id) }),
  }).select("clientId title category secondaryCategories description city venueType venueArea eventDate startTime endTime durationHours durationSummary artistsNeeded requirements deliverables specialInstructions references equipmentAndSpaceNotes budgetMode budgetMinPaise budgetMaxPaise travelCovered experiencePreference locationPreference workingMode expiresAt createdAt status").lean().exec();
  const savedOrder = new Map(saved.map((entry, index) => [String(entry.gigId), index]));
  const ordered = [...gigs].sort((a, b) => (savedOrder.get(String(a._id)) ?? 0) - (savedOrder.get(String(b._id)) ?? 0));
  return projectGigs(ordered, user, profile, rules, blockedDates);
}

const GIG_DAILY_CREATION_LIMIT = 10;
const GIG_DRAFT_LIMIT = 20;
const GIG_OPEN_LIMIT = 5;

function assertNoGigContactDetails(patch: { title?: string; description?: string }): void {
  if ([patch.title, patch.description].some((value) => value && findContactDetails(value).length > 0)) {
    throw new DomainError("invalid_input", CLIENT_GIG_CONTACT_MESSAGE);
  }
}

function toClientGig(gig: {
  _id: Types.ObjectId;
  status: string;
  [key: string]: unknown;
}) {
  return { ...gig, id: String(gig._id), _id: undefined };
}

function toManagedGig(row: Record<string, unknown> & { _id: Types.ObjectId }): EventGig {
  const date = (value: unknown) => value instanceof Date ? value.toISOString() : String(value ?? "");
  const startTime = String(row.startTime ?? "19:00");
  const durationHours = Number(row.durationHours ?? 0);
  const budgetMin = typeof row.budgetMinPaise === "number" ? row.budgetMinPaise / 100 : null;
  const budgetMax = typeof row.budgetMaxPaise === "number" ? row.budgetMaxPaise / 100 : null;
  const venueType = ["indoor", "outdoor", "both", "online"].includes(String(row.venueType))
    ? row.venueType as EventGig["venueType"]
    : "indoor";
  return {
    id: String(row._id),
    isSample: false,
    clientId: String(row.clientId ?? ""),
    clientDisplayName: "You",
    clientType: "individual",
    title: String(row.title ?? ""),
    category: String(row.category ?? "") as CategorySlug,
    secondaryCategories: Array.isArray(row.secondaryCategories) ? row.secondaryCategories as CategorySlug[] : [],
    eventType: String(row.title ?? ""),
    description: String(row.description ?? ""),
    eventDate: String(row.eventDate ?? ""),
    startTime,
    endTime: String(row.endTime || endTime(startTime, durationHours)),
    city: String(row.city ?? ""),
    venueType,
    headcount: typeof row.headcount === "number" ? row.headcount : undefined,
    urgent: row.urgent === true,
    venueArea: String(row.venueArea ?? ""),
    workingMode: venueType === "online" ? "remote" : "on_site",
    artistsNeeded: Number(row.artistsNeeded ?? row.headcount ?? 1),
    durationSummary: String(row.durationSummary || `${durationHours} hours`),
    requirements: String(row.requirements ?? ""),
    deliverables: String(row.deliverables ?? ""),
    specialInstructions: String(row.specialInstructions ?? ""),
    references: String(row.references ?? ""),
    equipmentAndSpaceNotes: String(row.equipmentAndSpaceNotes ?? ""),
    budgetMode: "range",
    budgetMinInr: budgetMin,
    budgetMaxInr: budgetMax,
    travelCovered: row.travelCovered === true,
    applicationDeadline: date(row.expiresAt),
    experiencePreference: String(row.experiencePreference ?? ""),
    locationPreference: String(row.locationPreference ?? ""),
    status: String(row.status) as GigStatus,
    createdAt: date(row.createdAt),
    updatedAt: date(row.updatedAt),
  };
}

export interface ClientGigItem {
  gig: EventGig;
  applicationCount: number;
  newApplicationCount: number;
  shortlistedCount: number;
}

export interface ClientGigCounts {
  draft: number;
  open: number;
  paused: number;
  filled: number;
  closed: number;
}

export interface ClientGigPage {
  items: ClientGigItem[];
  counts: ClientGigCounts;
  nextCursor: string | null;
}

export interface ClientGigDetail {
  gig: EventGig;
  applicantSummary: { total: number; byStatus: Record<string, number> };
}

export interface GigApplicantItem {
  applicationId: string;
  status: string;
  quotePaise: number;
  coverNote: string;
  submittedAt: string;
  artist: ArtistCardDto;
  portfolioPreview: { publicId: string; title: string } | null;
  matchReasons: string[];
}

export interface GigApplicantPage {
  items: GigApplicantItem[];
  nextCursor: string | null;
}

type GigApplicantSort = "best_match" | "lowest_quote" | "highest_rating" | "newest";
type ApplicantSortKey = (number | string)[];

function encodePageCursor(value: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function decodePageCursor(cursor: string | undefined, expectedSort: GigApplicantSort | "gigs"): Record<string, unknown> | null {
  if (!cursor) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!parsed || typeof parsed !== "object" || !("sort" in parsed) || parsed.sort !== expectedSort) throw new Error("Invalid cursor");
    return parsed as Record<string, unknown>;
  } catch {
    throw new DomainError("invalid_input", "This list cursor is invalid. Refresh and try again.");
  }
}

function compareApplicantKeys(left: ApplicantSortKey, right: ApplicantSortKey, sort: GigApplicantSort): number {
  const directions = sort === "lowest_quote"
    ? [1, -1, 1]
    : sort === "highest_rating"
      ? [-1, -1, 1]
      : sort === "newest"
        ? [-1, 1]
        : [-1, -1, -1, 1];
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (a === b) continue;
    return (a < b ? -1 : 1) * directions[index]!;
  }
  return left.length - right.length;
}

function applicantKey(item: GigApplicantItem, score: number, sort: GigApplicantSort): ApplicantSortKey {
  const submittedAt = Date.parse(item.submittedAt) || 0;
  if (sort === "lowest_quote") return [item.quotePaise, submittedAt, item.applicationId];
  if (sort === "highest_rating") return [item.artist.ratingAvg, submittedAt, item.applicationId];
  if (sort === "newest") return [submittedAt, item.applicationId];
  return [score, item.artist.ratingAvg, submittedAt, item.applicationId];
}

function isAfterApplicantCursor(key: ApplicantSortKey, cursor: ApplicantSortKey, sort: GigApplicantSort): boolean {
  return compareApplicantKeys(key, cursor, sort) > 0;
}

export async function listMyGigs(
  user: AuthenticatedUser,
  input: { status?: GigStatus; cursor?: string } = {},
): Promise<ClientGigPage> {
  const clientId = new Types.ObjectId(user.id);
  const cursor = decodePageCursor(input.cursor, "gigs");
  const after = cursor && typeof cursor.createdAt === "string" && typeof cursor.id === "string"
    && Types.ObjectId.isValid(cursor.id)
    ? {
      $or: [
        { createdAt: trusted({ $lt: new Date(cursor.createdAt) }) },
        { createdAt: new Date(cursor.createdAt), _id: trusted({ $lt: new Types.ObjectId(cursor.id) }) },
      ],
    }
    : null;
  if (cursor && !after) throw new DomainError("invalid_input", "This gig list cursor is invalid. Refresh and try again.");
  const [result] = await GigModel.aggregate<{
    counts: { _id: GigStatus; count: number }[];
    items: (Record<string, unknown> & { _id: Types.ObjectId; applicationCount: number; newApplicationCount: number; shortlistedCount: number })[];
  }>([
    { $match: { clientId } },
    {
      $facet: {
        counts: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        items: [
          ...(input.status ? [{ $match: { status: input.status } }] : []),
          ...(after ? [{ $match: after }] : []),
          { $sort: { createdAt: -1, _id: -1 } },
          { $limit: 21 },
          {
            $lookup: {
              from: ApplicationModel.collection.name,
              let: { gigId: "$_id" },
              pipeline: [
                { $match: { $expr: { $eq: ["$gigId", "$$gigId"] }, status: { $ne: "withdrawn" } } },
                {
                  $group: {
                    _id: null,
                    applicationCount: { $sum: 1 },
                    newApplicationCount: { $sum: { $cond: [{ $eq: ["$status", "submitted"] }, 1, 0] } },
                    shortlistedCount: { $sum: { $cond: [{ $eq: ["$status", "shortlisted"] }, 1, 0] } },
                  },
                },
              ],
              as: "applicantCounts",
            },
          },
          {
            $addFields: {
              applicationCount: { $ifNull: [{ $arrayElemAt: ["$applicantCounts.applicationCount", 0] }, 0] },
              newApplicationCount: { $ifNull: [{ $arrayElemAt: ["$applicantCounts.newApplicationCount", 0] }, 0] },
              shortlistedCount: { $ifNull: [{ $arrayElemAt: ["$applicantCounts.shortlistedCount", 0] }, 0] },
            },
          },
          { $project: { applicantCounts: 0 } },
        ],
      },
    },
  ]).exec();
  const counts: ClientGigCounts = { draft: 0, open: 0, paused: 0, filled: 0, closed: 0 };
  for (const row of result?.counts ?? []) counts[row._id] = row.count;
  const page = result?.items ?? [];
  const hasMore = page.length > 20;
  const selected = page.slice(0, 20);
  const last = selected.at(-1);
  return {
    items: selected.map((row) => ({
      gig: toManagedGig(row),
      applicationCount: row.applicationCount,
      newApplicationCount: row.newApplicationCount,
      shortlistedCount: row.shortlistedCount,
    })),
    counts,
    nextCursor: hasMore && last
      ? encodePageCursor({ sort: "gigs", createdAt: last.createdAt instanceof Date ? last.createdAt.toISOString() : String(last.createdAt), id: String(last._id) })
      : null,
  };
}

export async function getMyGig(user: AuthenticatedUser, gigId: string): Promise<ClientGigDetail> {
  if (!Types.ObjectId.isValid(gigId)) throw new DomainError("not_found", "Gig not found.");
  const [row] = await GigModel.aggregate<Record<string, unknown> & {
    _id: Types.ObjectId;
    applicantSummary: { _id: string; count: number }[];
  }>([
    { $match: { _id: new Types.ObjectId(gigId), clientId: new Types.ObjectId(user.id) } },
    {
      $lookup: {
        from: ApplicationModel.collection.name,
        let: { gigId: "$_id" },
        pipeline: [
          { $match: { $expr: { $eq: ["$gigId", "$$gigId"] }, status: { $ne: "withdrawn" } } },
          { $group: { _id: "$status", count: { $sum: 1 } } },
        ],
        as: "applicantSummary",
      },
    },
  ]).exec();
  if (!row) throw new DomainError("not_found", "Gig not found.");
  const byStatus: Record<string, number> = {
    submitted: 0, shortlisted: 0, in_negotiation: 0, accepted: 0, declined: 0, withdrawn: 0,
  };
  for (const item of row.applicantSummary) byStatus[item._id] = item.count;
  return {
    gig: toManagedGig(row),
    applicantSummary: { total: Object.values(byStatus).reduce((sum, count) => sum + count, 0), byStatus },
  };
}

export async function listGigApplicants(
  user: AuthenticatedUser,
  input: { gigId: string; status?: string; sort?: GigApplicantSort; cursor?: string },
): Promise<GigApplicantPage> {
  if (!Types.ObjectId.isValid(input.gigId)) throw new DomainError("not_found", "Gig not found.");
  const gig = await GigModel.findOne({ _id: new Types.ObjectId(input.gigId), clientId: new Types.ObjectId(user.id) })
    .select("_id category city title budgetMinPaise budgetMaxPaise")
    .lean()
    .exec();
  if (!gig) throw new DomainError("not_found", "Gig not found.");
  const sort = input.sort ?? "best_match";
  const cursor = decodePageCursor(input.cursor, sort);
  const cursorValues = cursor?.key;
  if (cursor && (!Array.isArray(cursorValues) || cursorValues.some((value) => typeof value !== "number" && typeof value !== "string"))) {
    throw new DomainError("invalid_input", "This applicant list cursor is invalid. Refresh and try again.");
  }
  const rows = await ApplicationModel.aggregate<{
    _id: Types.ObjectId;
    status: string;
    quotePaise: number;
    coverNote: string;
    createdAt: Date;
    artist: Record<string, unknown>;
  }>([
    { $match: { gigId: gig._id, ...(input.status ? { status: input.status } : {}) } },
    {
      $lookup: {
        from: ArtistProfileModel.collection.name,
        localField: "artistId",
        foreignField: "_id",
        pipeline: [{
          $lookup: {
            from: PortfolioItemModel.collection.name,
            let: { profileId: "$_id" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ["$artistId", "$$profileId"] },
                      { $eq: ["$status", "active"] },
                      { $eq: ["$kind", "image"] },
                      { $ne: ["$publicId", ""] },
                    ],
                  },
                },
              },
              { $sort: { order: 1, _id: 1 } },
              { $limit: 1 },
              { $project: { _id: 0, publicId: 1, title: 1 } },
            ],
            as: "portfolioPreview",
          },
        }, {
          $project: {
            slug: 1, displayName: 1, city: 1, primaryCategory: 1, secondaryCategories: 1,
            quickAnswers: 1, serviceCities: 1, cover: 1, avatar: 1, minServicePricePaise: 1,
            ratingAvg: 1, ratingCount: 1, completedBookings: 1, publishedAt: 1, responseStats: 1,
            portfolioPreview: 1,
          },
        }],
        as: "artist",
      },
    },
    { $unwind: "$artist" },
    { $project: { status: 1, quotePaise: 1, coverNote: 1, createdAt: 1, artist: 1 } },
  ]).exec();
  const items = rows.map((row) => {
    const artist = row.artist;
    const profile = {
      primaryCategory: String(artist.primaryCategory ?? ""),
      secondaryCategories: Array.isArray(artist.secondaryCategories) ? artist.secondaryCategories.map(String) : [],
      city: String(artist.city ?? ""),
      serviceCities: Array.isArray(artist.serviceCities) ? artist.serviceCities.map(String) : [],
      quickAnswers: artist.quickAnswers && typeof artist.quickAnswers === "object" ? artist.quickAnswers as Record<string, unknown> : {},
    };
    const match = scoreGigMatch({
      category: gig.category,
      city: gig.city,
      eventType: gig.title,
      budgetMinPaise: gig.budgetMinPaise,
      budgetMaxPaise: gig.budgetMaxPaise,
    }, profile);
    const item: GigApplicantItem = {
      applicationId: String(row._id),
      status: row.status,
      quotePaise: row.quotePaise,
      coverNote: row.coverNote,
      submittedAt: row.createdAt.toISOString(),
      artist: toCard(artist, undefined),
      portfolioPreview: Array.isArray(artist.portfolioPreview) && artist.portfolioPreview[0]
        ? {
          publicId: String((artist.portfolioPreview[0] as Record<string, unknown>).publicId),
          title: String((artist.portfolioPreview[0] as Record<string, unknown>).title),
        }
        : null,
      matchReasons: match.reasons,
    };
    return { item, score: match.score };
  });
  items.sort((left, right) => compareApplicantKeys(
    applicantKey(left.item, left.score, sort),
    applicantKey(right.item, right.score, sort),
    sort,
  ));
  const remaining = cursorValues
    ? items.filter(({ item, score }) => isAfterApplicantCursor(applicantKey(item, score, sort), cursorValues as ApplicantSortKey, sort))
    : items;
  const page = remaining.slice(0, 21);
  const hasMore = page.length > 20;
  const selected = page.slice(0, 20);
  const last = selected.at(-1);
  return {
    items: selected.map(({ item }) => item),
    nextCursor: hasMore && last
      ? encodePageCursor({ sort, key: applicantKey(last.item, last.score, sort) })
      : null,
  };
}

export async function saveClientGig(
  user: AuthenticatedUser,
  input: { gigId?: string; patch: Record<string, unknown> },
  now = new Date(),
) {
  const parsed = createGigPatchSchema(now).safeParse(input.patch);
  if (!parsed.success) {
    throw new DomainError("invalid_input", parsed.error.issues[0]?.message ?? "Check the gig details and try again.");
  }
  const patch = parsed.data;
  if (Object.keys(patch).length === 0) throw new DomainError("invalid_input", "Add at least one gig detail before saving.");
  assertNoGigContactDetails(patch);
  const clientId = new Types.ObjectId(user.id);
  if (!input.gigId) {
    const dayStart = istDateTimeToDate(istDateOnly(now), "00:00");
    const [createdToday, drafts] = await Promise.all([
      GigModel.countDocuments({ clientId, createdAt: trusted({ $gte: dayStart }) }).exec(),
      GigModel.countDocuments({ clientId, status: "draft" }).exec(),
    ]);
    if (createdToday >= GIG_DAILY_CREATION_LIMIT) {
      throw new DomainError("rate_limited", "You can create up to 10 gigs per day.");
    }
    if (drafts >= GIG_DRAFT_LIMIT) throw new DomainError("rate_limited", "You can keep up to 20 gig drafts.");
    const gig = await GigModel.create({
      clientId,
      ...patch,
      status: "draft",
      budgetMode: "range",
    });
    return toClientGig(gig.toObject() as { _id: Types.ObjectId; status: string; [key: string]: unknown });
  }
  if (!Types.ObjectId.isValid(input.gigId)) throw new DomainError("not_found", "Gig not found.");
  const gig = await GigModel.findOne({ _id: new Types.ObjectId(input.gigId), clientId }).exec();
  if (!gig) throw new DomainError("not_found", "Gig not found.");
  const budgetMin = patch.budgetMinPaise ?? gig.budgetMinPaise;
  const budgetMax = patch.budgetMaxPaise ?? gig.budgetMaxPaise;
  if (typeof budgetMin === "number" && typeof budgetMax === "number") {
    if (budgetMin > budgetMax) {
      throw new DomainError("invalid_input", "The maximum budget must be at least the minimum.");
    }
    if (budgetMax > budgetMin * 10) {
      throw new DomainError("invalid_input", "The maximum budget can't be more than 10 times the minimum.");
    }
  }

  if (gig.status !== "draft") {
    const applicationsExist = await ApplicationModel.exists({ gigId: gig._id });
    if (applicationsExist && (
      (patch.category !== undefined && patch.category !== gig.category)
      || (patch.secondaryCategories !== undefined
        && JSON.stringify(patch.secondaryCategories) !== JSON.stringify(gig.secondaryCategories))
      || (patch.eventDate !== undefined && patch.eventDate !== gig.eventDate)
    )) {
      throw new DomainError(
        "invalid_transition",
        "You can't change the category or event date after an artist has applied. Close this gig and post a new one instead.",
      );
    }
    const allowed = new Set(["description", "budgetMinPaise", "budgetMaxPaise", "durationHours", "category", "secondaryCategories", "eventDate"]);
    const invalid = Object.keys(patch).find((key) => !allowed.has(key));
    if (invalid) {
      throw new DomainError("invalid_transition", "Published gigs can only update the description, increase the budget, or change duration.");
    }
    if (patch.budgetMaxPaise !== undefined && patch.budgetMaxPaise < gig.budgetMaxPaise) {
      throw new DomainError("invalid_transition", "You can increase, but not lower, a published gig's budget.");
    }
    if (patch.budgetMinPaise !== undefined && patch.budgetMinPaise < gig.budgetMinPaise) {
      throw new DomainError("invalid_transition", "You can increase, but not lower, a published gig's budget.");
    }
    const merged = { ...gig.toObject(), ...patch };
    const missing = gigPublishMissingFields(merged, now);
    if (missing.length) throw new DomainError("invalid_input", missing[0]!);
  }

  for (const [key, value] of Object.entries(patch)) gig.set(key, value);
  gig.markModified("secondaryCategories");
  await gig.save();
  return toClientGig(gig.toObject() as { _id: Types.ObjectId; status: string; [key: string]: unknown });
}

export async function publishGig(user: AuthenticatedUser, gigId: string, now = new Date()) {
  if (!Types.ObjectId.isValid(gigId)) throw new DomainError("not_found", "Gig not found.");
  const gig = await GigModel.findOne({ _id: new Types.ObjectId(gigId), clientId: new Types.ObjectId(user.id) }).exec();
  if (!gig) throw new DomainError("not_found", "Gig not found.");
  if (gig.status === "closed" || gig.status === "filled") {
    throw new DomainError("invalid_transition", "This gig can no longer be published.");
  }
  const missing = gigPublishMissingFields(gig.toObject(), now);
  if (missing.length) throw new DomainError("invalid_input", missing[0]!);
  assertNoGigContactDetails({ title: gig.title, description: gig.description });
  const onboarding = await getClientOnboarding(user);
  if (!onboarding.completed) {
    const details = onboarding.missing.map((item) => item.label).join(", ");
    throw new DomainError("invalid_transition", `Complete client onboarding before publishing${details ? `: ${details}` : ""}.`);
  }
  if (gig.status !== "open") {
    const openCount = await GigModel.countDocuments({
      clientId: new Types.ObjectId(user.id),
      status: "open",
      _id: trusted({ $ne: gig._id }),
    }).exec();
    if (openCount >= GIG_OPEN_LIMIT) throw new DomainError("rate_limited", "You can have up to 5 open gigs at a time.");
  }
  const publishedAt = now;
  const eventDayEnd = istDateTimeToDate(addCalendarDays(gig.eventDate, -1), "23:59");
  const thirtyDays = new Date(publishedAt.valueOf() + 30 * 24 * 60 * 60 * 1_000);
  gig.status = "open";
  gig.publishedAt = publishedAt;
  gig.expiresAt = eventDayEnd < thirtyDays ? eventDayEnd : thirtyDays;
  gig.urgent = gig.eventDate <= addCalendarDays(istDateOnly(now), 7);
  await gig.save();
  await queueDailyGigMatchDigests(now);
  return toClientGig(gig.toObject() as { _id: Types.ObjectId; status: string; [key: string]: unknown });
}

export async function setClientGigStatus(
  user: AuthenticatedUser,
  gigId: string,
  status: "paused" | "open" | "closed",
) {
  if (!Types.ObjectId.isValid(gigId)) throw new DomainError("not_found", "Gig not found.");
  const gig = await GigModel.findOne({ _id: new Types.ObjectId(gigId), clientId: new Types.ObjectId(user.id) }).exec();
  if (!gig) throw new DomainError("not_found", "Gig not found.");
  if (gig.status === "closed" || gig.status === "filled") {
    throw new DomainError("invalid_transition", "Closed or filled gigs can't be reopened.");
  }
  if (status === "open" && gig.status === "draft") {
    throw new DomainError("invalid_transition", "Publish this draft through the publish action first.");
  }
  if (status === "paused" && gig.status !== "open" && gig.status !== "paused") {
    throw new DomainError("invalid_transition", "Only an open gig can be paused.");
  }
  if (status === "open" && gig.status !== "open") {
    const count = await GigModel.countDocuments({
      clientId: new Types.ObjectId(user.id),
      status: "open",
      _id: trusted({ $ne: gig._id }),
    }).exec();
    if (count >= GIG_OPEN_LIMIT) throw new DomainError("rate_limited", "You can have up to 5 open gigs at a time.");
    const missing = gigPublishMissingFields(gig.toObject(), new Date());
    if (missing.length) throw new DomainError("invalid_transition", missing[0]!);
  }
  if (status === "closed") {
    const submitted = await ApplicationModel.find({ gigId: gig._id, status: "submitted" })
      .select("_id artistId")
      .lean()
      .exec();
    const profileIds = submitted.map((application) => application.artistId);
    const profiles = await ArtistProfileModel.find({ _id: trusted({ $in: profileIds }) })
      .select("_id userId displayName")
      .lean()
      .exec();
    const userByProfile = new Map(profiles.map((profile) => [String(profile._id), profile]));
    const bookings = await BookingModel.find({ applicationId: trusted({ $in: submitted.map((row) => row._id) }) })
      .select("_id applicationId")
      .lean()
      .exec();
    const bookingByApplication = new Map(bookings.map((booking) => [String(booking.applicationId), String(booking._id)]));
    const conversations = await ConversationModel.find({
      "context.type": "booking",
      "context.refId": trusted({ $in: bookings.map((booking) => booking._id) }),
    }).select("_id context.refId").lean().exec();
    const conversationByBooking = new Map(conversations.map((conversation) => [String(conversation.context.refId), conversation]));
    for (const application of submitted) {
      const profile = userByProfile.get(String(application.artistId));
      const bookingId = bookingByApplication.get(String(application._id));
      const conversation = bookingId ? conversationByBooking.get(bookingId) : undefined;
      if (!profile || !conversation) continue;
      const body = `The client has closed "${gig.title}" and is no longer reviewing applications. Thank you for your interest.`;
      const [message] = await MessageModel.create([{
        conversationId: conversation._id,
        kind: "system",
        system: true,
        body,
      }]);
      await ConversationModel.updateOne(
        { _id: conversation._id },
        {
          $set: { lastMessageAt: message!.createdAt, lastMessagePreview: body.slice(0, 240) },
          $inc: { [`unread.${String(profile.userId)}`]: 1 },
        },
      ).exec();
      await notify({
        userId: String(profile.userId),
        type: "system",
        title: "Gig application update",
        body: `The client closed "${gig.title}". Thank you for applying.`,
        link: `/messages`,
        dedupeKey: `gig:${String(gig._id)}:closed:${String(application._id)}`,
        email: false,
      });
    }
  }
  gig.status = status;
  if (status === "open") {
    const now = new Date();
    const eventDayEnd = istDateTimeToDate(addCalendarDays(gig.eventDate, -1), "23:59");
    const thirtyDays = new Date(now.valueOf() + 30 * 24 * 60 * 60 * 1_000);
    gig.publishedAt = now;
    gig.urgent = gig.eventDate <= addCalendarDays(istDateOnly(now), 7);
    gig.expiresAt = eventDayEnd < thirtyDays
      ? eventDayEnd
      : thirtyDays;
  }
  await gig.save();
  return { status: gig.status };
}

export async function deleteClientGig(user: AuthenticatedUser, gigId: string) {
  if (!Types.ObjectId.isValid(gigId)) throw new DomainError("not_found", "Gig not found.");
  const gig = await GigModel.findOne({ _id: new Types.ObjectId(gigId), clientId: new Types.ObjectId(user.id) }).select("_id status").lean().exec();
  if (!gig) throw new DomainError("not_found", "Gig not found.");
  const hasApplications = await ApplicationModel.exists({ gigId: gig._id });
  if (gig.status !== "draft" || hasApplications) {
    if (gig.status === "closed" || gig.status === "filled") return { deleted: false as const, closed: true as const };
    await setClientGigStatus(user, gigId, "closed");
    return { deleted: false as const, closed: true as const };
  }
  await GigModel.deleteOne({ _id: gig._id, clientId: new Types.ObjectId(user.id), status: "draft" }).exec();
  return { deleted: true as const, closed: false as const };
}

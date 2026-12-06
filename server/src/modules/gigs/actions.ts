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
import type { CategorySlug } from "../../../../src/types/marketplace";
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

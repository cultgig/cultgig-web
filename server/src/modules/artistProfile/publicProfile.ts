import { createHash } from "node:crypto";
import { Types } from "mongoose";
import { z } from "zod";
import { artistSignals } from "../../../../src/domain/safety";
import { SHOWN_REVIEW_STATUSES } from "../../../../src/domain/reviews";
import {
  PROFILE_AVAILABILITY_DAYS,
  PROFILE_PORTFOLIO_PAGE,
  PROFILE_REVIEW_PAGE,
  type PublicArtistProfileDto,
  type PublicPortfolioItem,
  type PublicReview,
} from "../../../../src/domain/publicProfile";
import { addCalendarDays, istDateOnly } from "../../../../src/domain/availability";
import { trusted } from "../../lib/db";
import { DomainError } from "../../lib/errors";
import {
  ArtistProfileModel,
  AvailabilityRuleModel,
  BlockedDateModel,
  BookingModel,
  PortfolioItemModel,
  ReviewModel,
  ServiceModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { reviewsAfter } from "../reviews/actions";
import { computeAvailableDates, responseSpeedLabel } from "./actions";

export const PROFILE_CACHE_TTL_MS = 60_000;
const PROFILE_CACHE_MAX = 500;

export const publicProfileInput = z.object({
  profileId: z.string().trim().min(1).max(40).optional(),
  slug: z.string().trim().toLowerCase().min(1).max(60).optional(),
  portfolioCursor: z.object({ order: z.number().int().min(0), id: z.string().regex(/^[a-f\d]{24}$/i) }).strict().optional(),
  reviewCursor: z.object({ createdAt: z.string().datetime(), id: z.string().regex(/^[a-f\d]{24}$/i) }).strict().optional(),
}).strict().refine((input) => Boolean(input.profileId ?? input.slug), { message: "Name the artist." });
export type PublicProfileInput = z.output<typeof publicProfileInput>;

const UNIT_LABEL: Record<string, string> = {
  per_event: "per event",
  per_hour: "per hour",
  per_day: "per day",
  per_piece: "per piece",
};

const SERVICE_UNIT_RANK = ["per_event", "per_day", "per_hour", "per_piece"];

interface CacheEntry { at: number; etag: string; body: PublicArtistProfileDto }
const cache = new Map<string, CacheEntry>();

export function resetPublicProfileCacheForTests(): void {
  cache.clear();
}

function notAvailable(): never {
  throw new DomainError("not_found", "This artist profile isn't available.");
}

async function portfolioPage(artistId: unknown, cursor?: { order: number; id: string }) {
  const after = cursor
    ? { $or: [{ order: trusted({ $gt: cursor.order }) }, { order: cursor.order, _id: trusted({ $gt: new Types.ObjectId(cursor.id) }) }] }
    : {};
  const rows = await PortfolioItemModel.find({ artistId, status: "active", ...after })
    .select("kind publicId url posterUrl durationSec title caption order")
    .sort({ order: 1, _id: 1 })
    .limit(PROFILE_PORTFOLIO_PAGE + 1)
    .lean()
    .exec();
  return shapePortfolio(rows);
}

function shapePortfolio(rows: any[]) {
  const page = rows.slice(0, PROFILE_PORTFOLIO_PAGE);
  const last = page.at(-1);
  const items: PublicPortfolioItem[] = page.map((item: any) => ({
    id: String(item._id),
    kind: item.kind,
    title: item.title,
    caption: item.caption ?? "",
    publicId: item.publicId ?? "",
    url: item.url,
    posterUrl: item.posterUrl ?? "",
    durationSec: item.durationSec ?? null,
  }));
  return {
    items,
    nextCursor: rows.length > page.length && last ? { order: (last as any).order as number, id: String((last as any)._id) } : null,
  };
}

async function reviewPage(artistUserId: unknown, cursor?: { createdAt: string; id: string }) {
  const rows = await ReviewModel.find({ artistId: artistUserId, status: trusted({ $in: SHOWN_REVIEW_STATUSES }), ...reviewsAfter(cursor) })
    .select("rating text artistReply createdAt")
    .sort({ createdAt: -1, _id: -1 })
    .limit(PROFILE_REVIEW_PAGE + 1)
    .lean()
    .exec();
  return shapeReviews(rows);
}

function shapeReviews(rows: any[]) {
  const page = rows.slice(0, PROFILE_REVIEW_PAGE);
  const last = page.at(-1) as any;
  const items: PublicReview[] = page.map((review: any) => ({
    id: String(review._id),
    rating: review.rating,
    text: review.text,
    artistReply: review.artistReply ?? "",
    createdAt: review.createdAt.toISOString(),
  }));
  return {
    items,
    nextCursor: rows.length > page.length && last ? { createdAt: last.createdAt.toISOString(), id: String(last._id) } : null,
  };
}

async function loadProfile(input: PublicProfileInput) {
  const filter = input.slug
    ? { slug: input.slug }
    : Types.ObjectId.isValid(input.profileId ?? "")
      ? { _id: new Types.ObjectId(input.profileId) }
      : { slug: String(input.profileId).toLowerCase() };
  const profile = await ArtistProfileModel.findOne(filter).lean().exec();
  if (!profile || profile.status !== "published") return notAvailable();
  const owner = await UserModel.findOne({ _id: profile.userId, status: "active" }).select("_id").lean().exec();
  if (!owner) return notAvailable();
  return profile;
}

/**
 * The profile, its owner and every section of the first page, in one command. A profile view is the
 * most common client read, and eight separate lookups would cost eight database operations.
 */
async function loadFirstPage(input: PublicProfileInput, now: Date) {
  const start = istDateOnly(now);
  const end = addCalendarDays(start, PROFILE_AVAILABILITY_DAYS - 1);
  const filter = input.slug
    ? { slug: input.slug }
    : Types.ObjectId.isValid(input.profileId ?? "")
      ? { _id: new Types.ObjectId(input.profileId) }
      : { slug: String(input.profileId).toLowerCase() };
  const [row] = await ArtistProfileModel.aggregate<Record<string, any>>([
    { $match: filter },
    { $limit: 1 },
    { $lookup: { from: UserModel.collection.name, localField: "userId", foreignField: "_id", pipeline: [{ $match: { status: "active" } }, { $project: { _id: 1 } }], as: "ownerRow" } },
    { $lookup: { from: ServiceModel.collection.name, localField: "_id", foreignField: "artistId", pipeline: [{ $match: { isActive: true } }, { $project: { title: 1, basePricePaise: 1, unit: 1, inclusions: 1 } }, { $sort: { basePricePaise: 1, _id: 1 } }, { $limit: 50 }], as: "serviceRows" } },
    { $lookup: { from: PortfolioItemModel.collection.name, localField: "_id", foreignField: "artistId", pipeline: [{ $match: { status: "active" } }, { $project: { kind: 1, publicId: 1, url: 1, posterUrl: 1, durationSec: 1, title: 1, caption: 1, order: 1 } }, { $sort: { order: 1, _id: 1 } }, { $limit: PROFILE_PORTFOLIO_PAGE + 1 }], as: "portfolioRows" } },
    { $lookup: { from: ReviewModel.collection.name, localField: "userId", foreignField: "artistId", pipeline: [{ $match: { status: { $in: [...SHOWN_REVIEW_STATUSES] } } }, { $project: { rating: 1, text: 1, artistReply: 1, createdAt: 1 } }, { $sort: { createdAt: -1, _id: -1 } }, { $limit: PROFILE_REVIEW_PAGE + 1 }], as: "reviewRows" } },
    { $lookup: { from: BlockedDateModel.collection.name, localField: "_id", foreignField: "artistId", pipeline: [{ $match: { date: { $gte: start, $lte: end } } }, { $project: { date: 1 } }], as: "blockedRows" } },
    { $lookup: { from: AvailabilityRuleModel.collection.name, localField: "_id", foreignField: "artistId", pipeline: [{ $project: { weekly: 1, leadTimeDays: 1, maxBookingsPerDay: 1 } }, { $limit: 1 }], as: "ruleRow" } },
    { $lookup: { from: BookingModel.collection.name, localField: "userId", foreignField: "artistId", pipeline: [{ $match: { status: { $in: ["awaiting_payment", "confirmed", "in_progress", "completion_pending"] }, eventDate: { $gte: start, $lte: end } } }, { $project: { eventDate: 1 } }], as: "bookingRows" } },
  ]).exec();
  if (!row || row.status !== "published" || !row.ownerRow?.length) return notAvailable();
  return { profile: row, start };
}

async function buildProfile(page: Awaited<ReturnType<typeof loadFirstPage>>, now: Date): Promise<PublicArtistProfileDto> {
  const { profile, start } = page;
  const services = profile.serviceRows as any[];
  const portfolio = shapePortfolio(profile.portfolioRows);
  const reviews = shapeReviews(profile.reviewRows);
  const blockedDates = profile.blockedRows as any[];
  const availability = profile.ruleRow?.[0] ?? null;
  const bookings = profile.bookingRows as any[];
  const open = new Set(computeAvailableDates({ blockedDates, availability, bookings, start, now }));
  const availabilityMap: Record<string, boolean> = {};
  for (let offset = 0; offset < PROFILE_AVAILABILITY_DAYS; offset += 1) {
    const key = addCalendarDays(start, offset);
    availabilityMap[key] = open.has(key);
  }
  const median = profile.responseStats?.medianReplyMinutes;
  return {
    id: String(profile._id),
    slug: profile.slug,
    displayName: profile.displayName,
    tagline: profile.tagline ?? "",
    bio: profile.bio ?? "",
    primaryCategory: profile.primaryCategory as PublicArtistProfileDto["primaryCategory"],
    city: profile.city ?? "",
    state: profile.state ?? "",
    coverPublicId: (profile.cover as { publicId?: string } | undefined)?.publicId ?? "",
    avatarPublicId: (profile.avatar as { publicId?: string } | undefined)?.publicId ?? "",
    ratingAvg: profile.ratingAvg ?? 0,
    ratingCount: profile.ratingCount ?? 0,
    responseLabel: responseSpeedLabel(typeof median === "number" ? median : null),
    completedBookings: profile.completedBookings ?? 0,
    signals: artistSignals({
      completedBookings: profile.completedBookings ?? 0,
      medianReplyMinutes: typeof median === "number" ? median : null,
      publishedAt: profile.publishedAt ?? null,
    }),
    languages: [...(profile.languages ?? [])],
    travel: { mode: profile.travel ?? "local", radiusKm: profile.travelRadiusKm ?? 0, cities: [...(profile.serviceCities ?? [])] },
    services: services
      .slice()
      .sort((a: any, b: any) => a.basePricePaise - b.basePricePaise || SERVICE_UNIT_RANK.indexOf(a.unit) - SERVICE_UNIT_RANK.indexOf(b.unit))
      .map((service: any) => ({
        id: String(service._id),
        title: service.title,
        fromPricePaise: service.basePricePaise,
        unit: UNIT_LABEL[service.unit] ?? "per event",
        inclusions: [...(service.inclusions ?? [])],
      })),
    portfolio,
    reviews,
    availability: availabilityMap,
  };
}

export interface ProfileConditional {
  ifNoneMatch: string | null;
  etag?: string;
}

export const NOT_MODIFIED = Symbol("not-modified");

/**
 * The client's view of one artist. The first page is served from a 60-second per-slug cache with an
 * ETag, so a repeat visit costs no database work and a matching `If-None-Match` costs no body.
 * Cursor requests read one section live.
 */
export async function getPublicArtistProfile(
  input: PublicProfileInput,
  conditional?: ProfileConditional,
  now = new Date(),
): Promise<PublicArtistProfileDto | { portfolio: PublicArtistProfileDto["portfolio"] } | { reviews: PublicArtistProfileDto["reviews"] } | typeof NOT_MODIFIED> {
  if (input.portfolioCursor || input.reviewCursor) {
    const profile = await loadProfile(input);
    if (input.portfolioCursor) return { portfolio: await portfolioPage(profile._id, input.portfolioCursor) };
    return { reviews: await reviewPage(profile.userId, input.reviewCursor) };
  }

  const key = input.slug ?? (Types.ObjectId.isValid(input.profileId ?? "") ? `id:${input.profileId}` : String(input.profileId).toLowerCase());
  const hit = cache.get(key);
  if (hit && now.getTime() - hit.at < PROFILE_CACHE_TTL_MS && now.getTime() >= hit.at) {
    return respond(hit, conditional);
  }
  const page = await loadFirstPage(input, now);
  const profile = page.profile;
  const body = await buildProfile(page, now);
  const etag = `"${createHash("sha1").update(JSON.stringify(body)).digest("hex").slice(0, 20)}"`;
  const entry: CacheEntry = { at: now.getTime(), etag, body };
  if (cache.size >= PROFILE_CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, entry);
  // Reachable under both its id and its slug, so renames and old links share one entry.
  cache.set(profile.slug, entry);
  return respond(entry, conditional);
}

function respond(entry: CacheEntry, conditional?: ProfileConditional) {
  if (conditional) {
    conditional.etag = entry.etag;
    if (conditional.ifNoneMatch && conditional.ifNoneMatch.split(",").some((tag) => tag.trim() === entry.etag)) return NOT_MODIFIED;
  }
  return entry.body;
}

import { Types } from "mongoose";
import { z } from "zod";
import {
  ARTIST_SEARCH_COUNT_CAP,
  ARTIST_SEARCH_MAX_LIMIT,
  ARTIST_SEARCH_MAX_QUERY,
  ARTIST_SEARCH_SORTS,
  type ArtistCardDto,
  type ArtistSearchSort,
  type SearchArtistsResult,
  type SearchFacets,
} from "../../../../src/domain/artistSearch";
import { artistSignals } from "../../../../src/domain/safety";
import { ONBOARDING_CATEGORIES, ONBOARDING_QUESTION_OPTIONS, getPublicSpecialtyChips } from "../../../../src/domain/onboardingQuestions";
import { DomainError } from "../../lib/errors";
import { trusted } from "../../lib/db";
import { ArtistProfileModel, AvailabilityRuleModel, BlockedDateModel, BookingModel } from "../../models/Marketplace";
import { responseSpeedLabel } from "../artistProfile/actions";

const text = (max: number) => z.string().trim().max(max);

export const searchArtistsInput = z.object({
  q: text(ARTIST_SEARCH_MAX_QUERY).optional(),
  category: z.enum(ONBOARDING_CATEGORIES).optional(),
  categories: z.array(z.enum(ONBOARDING_CATEGORIES)).max(3).optional(),
  city: text(80).optional(),
  minPricePaise: z.number().int().min(0).max(1_000_000_000).optional(),
  maxPricePaise: z.number().int().min(0).max(1_000_000_000).optional(),
  minRating: z.union([z.literal(0), z.literal(3), z.literal(4), z.literal(4.5)]).optional(),
  availableOn: z.string().date().optional(),
  eventType: z.enum(ONBOARDING_QUESTION_OPTIONS.eventSpecialties).optional(),
  sort: z.enum(ARTIST_SEARCH_SORTS).optional(),
  cursor: z.string().max(400).optional(),
  limit: z.number().int().min(1).max(ARTIST_SEARCH_MAX_LIMIT).default(ARTIST_SEARCH_MAX_LIMIT),
}).strict().refine(
  (input) => input.minPricePaise === undefined || input.maxPricePaise === undefined || input.minPricePaise <= input.maxPricePaise,
  { message: "The lowest price can't be above the highest.", path: ["minPricePaise"] },
);
export type SearchArtistsParsedInput = z.output<typeof searchArtistsInput>;

/** Sort keys, then _id. The last key is unique, so a cursor always names exactly one place. */
interface SortKey { field: string; dir: 1 | -1 }
const SORT_KEYS: Record<Exclude<ArtistSearchSort, "best">, SortKey[]> = {
  rating: [{ field: "ratingAvg", dir: -1 }, { field: "ratingCount", dir: -1 }, { field: "_id", dir: -1 }],
  price_low: [{ field: "minServicePricePaise", dir: 1 }, { field: "_id", dir: 1 }],
  price_high: [{ field: "minServicePricePaise", dir: -1 }, { field: "_id", dir: -1 }],
  newest: [{ field: "publishedAt", dir: -1 }, { field: "_id", dir: -1 }],
};
const BEST_KEYS: SortKey[] = [
  { field: "ratingAvg", dir: -1 }, { field: "completedBookings", dir: -1 }, { field: "publishedAt", dir: -1 }, { field: "_id", dir: -1 },
];
const SCORE_KEYS: SortKey[] = [{ field: "_score", dir: -1 }, { field: "_id", dir: -1 }];

type CursorValue = number | string | null;
interface CursorPayload { sort: string; values: CursorValue[] }

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(cursor: string, sort: string, width: number): CursorValue[] {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as Partial<CursorPayload>;
    const values = parsed.values;
    const idValue = values?.[width - 1];
    if (parsed.sort !== sort || !Array.isArray(values) || values.length !== width
      || typeof idValue !== "string" || !/^[a-f\d]{24}$/i.test(idValue)
      || values.slice(0, -1).some((value) => value !== null && typeof value !== "number")) {
      throw new Error("shape");
    }
    return values;
  } catch {
    throw new DomainError("invalid_input", "That page of results is no longer valid. Start the search again.");
  }
}

function comparable(field: string, value: CursorValue): unknown {
  if (field === "_id") return new Types.ObjectId(String(value));
  if (field === "publishedAt" && typeof value === "number") return new Date(value);
  return value;
}

/** "Everything after this row" for a keyset cursor, over the given sort keys. Null sorts last when descending. */
function afterCursor(keys: SortKey[], values: CursorValue[]): Record<string, unknown> {
  const branches: Record<string, unknown>[] = [];
  keys.forEach((key, index) => {
    const equal: Record<string, unknown> = {};
    for (let before = 0; before < index; before += 1) {
      const prior = keys[before]!;
      equal[prior.field] = values[before] === null ? null : comparable(prior.field, values[before]!);
    }
    const value = values[index]!;
    if (value === null) {
      // Nothing sorts after null when descending except other nulls, which the tiebreak branch covers.
      return;
    }
    const operator = key.dir === -1 ? "$lt" : "$gt";
    const strict = { [key.field]: trusted({ [operator]: comparable(key.field, value) }) };
    branches.push(
      key.dir === -1 && key.field !== "_id"
        ? { ...equal, $or: [strict, { [key.field]: null }] }
        : { ...equal, ...strict },
    );
  });
  return { $or: branches };
}

function cursorValuesOf(row: Record<string, unknown>, keys: SortKey[]): CursorValue[] {
  return keys.map(({ field }) => {
    const value = row[field];
    if (field === "_id") return String(value);
    if (value instanceof Date) return value.getTime();
    return typeof value === "number" ? value : null;
  });
}

/**
 * One indexed read answers "who is not free on this day": blocked dates for the day, plus the weekly
 * rules that rule the weekday in or out. An artist with no rule record follows the default week
 * (Monday to Friday), so a weekend date can only match artists who opted in to it.
 */
async function availabilityFilter(date: string): Promise<{ include?: Types.ObjectId[]; exclude: Types.ObjectId[] }> {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const defaultOpen = weekday >= 1 && weekday <= 5;
  // Inside an aggregation nothing is sanitised, and every value here is built by the server.
  const ruleMatch = trusted(defaultOpen
    ? { "weekly.0": { $exists: true }, weekly: { $not: { $elemMatch: { day: weekday, available: true } } } }
    : { weekly: { $elemMatch: { day: weekday, available: true } } });
  const rows = await BlockedDateModel.aggregate<{ artistId: Types.ObjectId; why: "blocked" | "rule" }>([
    { $match: { date } },
    { $project: { _id: 0, artistId: 1, why: { $literal: "blocked" } } },
    {
      $unionWith: {
        coll: AvailabilityRuleModel.collection.collectionName,
        pipeline: [{ $match: ruleMatch }, { $project: { _id: 0, artistId: 1, why: { $literal: "rule" } } }, { $limit: 5_000 }],
      },
    },
    { $limit: 10_000 },
  ]).exec();
  const blocked = rows.filter((row) => row.why === "blocked").map((row) => row.artistId);
  const ruled = rows.filter((row) => row.why === "rule").map((row) => row.artistId);
  return defaultOpen ? { exclude: [...blocked, ...ruled] } : { include: ruled, exclude: blocked };
}

function buildMatch(input: SearchArtistsParsedInput, availability: Awaited<ReturnType<typeof availabilityFilter>> | null, sort: ArtistSearchSort) {
  const clauses: Record<string, unknown>[] = [{ status: "published" }];
  if (input.q) clauses.push({ $text: trusted({ $search: input.q }) });
  if (input.categories?.length) {
    clauses.push({
      $or: [
        { primaryCategory: trusted({ $in: input.categories }) },
        { secondaryCategories: trusted({ $in: input.categories }) },
      ],
    });
  } else if (input.category) {
    clauses.push({ primaryCategory: input.category });
  }
  if (input.city) clauses.push({ city: input.city });
  // Two artists "fit" a budget when some service of theirs falls inside it: cheapest <= max, dearest >= min.
  // Both are the denormalised fields, so this uses {status, minServicePricePaise} and never joins services.
  if (input.maxPricePaise !== undefined) clauses.push({ minServicePricePaise: trusted({ $gte: 0, $lte: input.maxPricePaise }) });
  if (input.minPricePaise !== undefined) clauses.push({ maxServicePricePaise: trusted({ $gte: input.minPricePaise }) });
  if (sort === "price_low" || sort === "price_high") clauses.push({ minServicePricePaise: trusted({ $gte: 0 }) });
  if (input.minRating) clauses.push({ ratingAvg: trusted({ $gte: input.minRating }) });
  if (input.eventType) clauses.push({ "quickAnswers.eventSpecialties": input.eventType });
  if (availability) {
    if (availability.include) clauses.push({ _id: trusted({ $in: availability.include }) });
    if (availability.exclude.length) clauses.push({ _id: trusted({ $nin: availability.exclude }) });
  }
  return clauses;
}

export const CARD_PROJECTION = {
  slug: 1, displayName: 1, city: 1, primaryCategory: 1, quickAnswers: 1,
  "cover.publicId": 1, "avatar.publicId": 1,
  minServicePricePaise: 1, ratingAvg: 1, ratingCount: 1, completedBookings: 1, publishedAt: 1,
  "responseStats.medianReplyMinutes": 1, _score: 1,
};

export function toCard(row: Record<string, any>, availableOn: boolean | undefined): ArtistCardDto {
  const median = row.responseStats?.medianReplyMinutes;
  return {
    id: String(row._id),
    slug: String(row.slug),
    displayName: String(row.displayName),
    city: String(row.city ?? ""),
    primaryCategory: row.primaryCategory,
    specialtyChips: getPublicSpecialtyChips(row.quickAnswers, String(row.primaryCategory)).slice(0, 3),
    coverPublicId: String(row.cover?.publicId ?? ""),
    avatarPublicId: String(row.avatar?.publicId ?? ""),
    fromPricePaise: typeof row.minServicePricePaise === "number" ? row.minServicePricePaise : null,
    ratingAvg: Number(row.ratingAvg ?? 0),
    ratingCount: Number(row.ratingCount ?? 0),
    responseLabel: responseSpeedLabel(typeof median === "number" ? median : null),
    signals: artistSignals({
      completedBookings: Number(row.completedBookings ?? 0),
      medianReplyMinutes: typeof median === "number" ? median : null,
      publishedAt: row.publishedAt ?? null,
    }),
    ...(availableOn === undefined ? {} : { isAvailableOnRequestedDate: availableOn }),
  };
}

/**
 * Public artist search. At most three database operations: the availability read (only when a date is
 * asked for), the page itself, and, on the first page only, a count capped at 500.
 */
export async function searchArtists(
  raw: SearchArtistsParsedInput,
  options: { excludeBookedByClientId?: Types.ObjectId } = {},
): Promise<SearchArtistsResult> {
  const input = raw;
  const sort: ArtistSearchSort = input.sort ?? "best";
  const useScore = Boolean(input.q) && sort === "best";
  const keys = useScore ? SCORE_KEYS : sort === "best" ? BEST_KEYS : SORT_KEYS[sort];
  const sortName = useScore ? "score" : sort;
  const after = input.cursor ? afterCursor(keys, decodeCursor(input.cursor, sortName, keys.length)) : null;

  const availability = input.availableOn ? await availabilityFilter(input.availableOn) : null;
  const clauses = buildMatch(input, availability, sort);
  const base = clauses.length === 1 ? clauses[0]! : { $and: clauses };
  const sortStage = Object.fromEntries(keys.map(({ field, dir }) => [field, dir]));

  const pipeline: Record<string, unknown>[] = useScore
    ? [
      { $match: base },
      { $addFields: { _score: { $meta: "textScore" } } },
      ...(after ? [{ $match: after }] : []),
    ]
    : [{ $match: after ? { $and: [...clauses, after] } : base }];
  if (options.excludeBookedByClientId) {
    pipeline.push(
      {
        $lookup: {
          from: BookingModel.collection.collectionName,
          let: { artistUserId: "$userId" },
          pipeline: [
            {
              $match: {
                clientId: options.excludeBookedByClientId,
                status: trusted({ $in: ["offer_accepted", "awaiting_payment", "confirmed", "in_progress", "completion_pending", "completed", "cancelled", "disputed"] }),
                $expr: trusted({ $eq: ["$artistId", "$$artistUserId"] }),
              },
            },
            { $limit: 1 },
            { $project: { _id: 1 } },
          ],
          as: "priorClientBooking",
        },
      },
      { $match: trusted({ "priorClientBooking.0": { $exists: false } }) },
    );
  }
  pipeline.push({ $sort: sortStage }, { $limit: input.limit + 1 }, { $project: CARD_PROJECTION });

  const [rows, approximateCount] = await Promise.all([
    ArtistProfileModel.aggregate<Record<string, unknown>>(pipeline as never).exec(),
    input.cursor ? Promise.resolve(undefined) : ArtistProfileModel.countDocuments(base, { limit: ARTIST_SEARCH_COUNT_CAP }).exec(),
  ]);
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  const nextCursor = rows.length > input.limit && last
    ? encodeCursor({ sort: sortName, values: cursorValuesOf(last, keys) })
    : null;
  return {
    // Every returned row already passed the availability filter, so the flag is true when a date was asked for.
    items: page.map((row) => toCard(row, input.availableOn ? true : undefined)),
    nextCursor,
    totalIsApproximate: true,
    ...(approximateCount === undefined ? {} : { approximateCount }),
  };
}

const FACETS_TTL_MS = 10 * 60_000;
let facetsCache: { value: Promise<SearchFacets>; expiresAt: number } | null = null;

export function resetSearchFacetsCacheForTests(): void {
  facetsCache = null;
}

async function loadFacets(): Promise<SearchFacets> {
  const [row] = await ArtistProfileModel.aggregate<{
    categories: { _id: string; count: number }[];
    cities: { _id: string; count: number }[];
    price: { min: number; max: number }[];
  }>([
    { $match: { status: "published" } },
    {
      $facet: {
        categories: [{ $group: { _id: "$primaryCategory", count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }, { $limit: 40 }],
        cities: [
          { $match: { city: { $ne: "" } } },
          { $group: { _id: "$city", count: { $sum: 1 } } },
          { $sort: { count: -1, _id: 1 } },
          { $limit: 20 },
        ],
        price: [
          { $match: { minServicePricePaise: { $gte: 0 } } },
          { $group: { _id: null, min: { $min: "$minServicePricePaise" }, max: { $max: "$maxServicePricePaise" } } },
        ],
      },
    },
  ]).exec();
  const price = row?.price[0];
  return {
    categories: (row?.categories ?? []).map((item) => ({ slug: item._id as SearchFacets["categories"][number]["slug"], count: item.count })),
    cities: (row?.cities ?? []).map((item) => ({ city: item._id, count: item.count })),
    priceRange: price ? { minPaise: price.min, maxPaise: price.max } : null,
  };
}

/** Counts change slowly and a screen asks on every visit, so one read serves everyone for ten minutes. */
export async function getSearchFacets(
  filters: { category?: SearchFacets["categories"][number]["slug"]; city?: string } = {},
  now = Date.now(),
): Promise<SearchFacets> {
  if (filters.category || filters.city) {
    const match: Record<string, unknown> = { status: "published", minServicePricePaise: trusted({ $gte: 0 }) };
    if (filters.category) match.$or = [
      { primaryCategory: filters.category },
      { secondaryCategories: filters.category },
    ];
    if (filters.city) {
      match.$and = [
        ...(Array.isArray(match.$or) ? [{ $or: match.$or as Record<string, unknown>[] }] : []),
        { $or: [{ city: filters.city }, { serviceCities: filters.city }] },
      ];
      delete match.$or;
    }
    const prices = await ArtistProfileModel.find(match)
      .select("minServicePricePaise maxServicePricePaise")
      .limit(5_000)
      .lean()
      .exec();
    const values = prices
      .map((artist) => artist.minServicePricePaise)
      .filter((price): price is number => typeof price === "number")
      .sort((left, right) => left - right);
    const p25Paise = values.length ? values[Math.floor((values.length - 1) * 0.25)]! : undefined;
    const minPaise = values[0];
    const maxPaise = prices.reduce((maximum, artist) =>
      typeof artist.maxServicePricePaise === "number" ? Math.max(maximum, artist.maxServicePricePaise) : maximum,
    0);
    const general = await getSearchFacets({}, now);
    return {
      ...general,
      priceRange: minPaise === undefined ? null : { minPaise, maxPaise, ...(p25Paise === undefined ? {} : { p25Paise }) },
      priceRangeScope: {
        ...(filters.category ? { category: filters.category } : {}),
        ...(filters.city ? { city: filters.city } : {}),
      },
    };
  }
  if (!facetsCache || facetsCache.expiresAt <= now) {
    const value = loadFacets();
    facetsCache = { value, expiresAt: now + FACETS_TTL_MS };
    // A failed read must not be remembered for ten minutes.
    value.catch(() => { if (facetsCache?.value === value) facetsCache = null; });
  }
  return facetsCache.value;
}

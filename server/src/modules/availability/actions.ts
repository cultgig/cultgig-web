import { trusted } from "../../lib/db";
import { UserModel } from "../../models/User";
import { Types } from "mongoose";
import {
  addCalendarDays,
  calendarDayDistance,
  isDateBookable,
  isDateOnly,
  istDateOnly,
  type AvailabilityRules,
} from "../../../../src/domain/availability";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  ArtistProfileModel,
  AvailabilityRuleModel,
  BlockedDateModel,
  BookingModel,
  GigModel,
  ServiceModel,
} from "../../models/Marketplace";

const LIVE_BOOKING_STATUSES = ["awaiting_payment", "confirmed", "in_progress", "completion_pending"] as const;
const DEFAULT_WEEKLY = Array.from({ length: 7 }, (_, day) => ({ day, available: day >= 1 && day <= 5 }));

type DateRange = { from: string; to: string };
type BlockedRecord = { date: string; reason: "manual" | "booking" | "hold"; note?: string };
type BookingRecord = { _id: Types.ObjectId; eventDate: string; status: string; gigId?: Types.ObjectId; serviceId?: Types.ObjectId };

function assertRange({ from, to }: DateRange): void {
  if (!isDateOnly(from) || !isDateOnly(to) || from > to || calendarDayDistance(from, to) > 365) {
    throw new DomainError("invalid_input", "Choose a valid date range of up to 366 days.");
  }
}

async function ownedArtist(user: AuthenticatedUser) {
  const profile = await ArtistProfileModel.findOne({ userId: new Types.ObjectId(user.id) }).select("_id slug status").lean().exec();
  if (!profile) throw new DomainError("not_found", "Your artist profile could not be found.");
  return profile;
}

function rulesFromRecord(record: {
  weekly?: { day: number; available: boolean }[];
  leadTimeDays?: number;
  maxBookingsPerDay?: number;
} | null): AvailabilityRules & { maxBookingsPerDay: number } {
  return {
    weekly: record?.weekly?.length ? record.weekly : DEFAULT_WEEKLY,
    leadTimeDays: record?.leadTimeDays ?? 0,
    maxBookingsPerDay: record?.maxBookingsPerDay ?? 1,
  };
}

export async function availabilityData(profileId: Types.ObjectId, userId: Types.ObjectId, range: DateRange) {
  assertRange(range);
  const [ruleRecord, blockedRecords, bookings] = await Promise.all([
    AvailabilityRuleModel.findOne({ artistId: profileId }).select("weekly leadTimeDays maxBookingsPerDay").lean().exec(),
    BlockedDateModel.find({ artistId: profileId, date: trusted({ $gte: range.from, $lte: range.to }) })
      .select("date reason note")
      .lean()
      .exec() as Promise<BlockedRecord[]>,
    BookingModel.find({
      artistId: userId,
      eventDate: trusted({ $gte: range.from, $lte: range.to }),
      status: trusted({ $in: LIVE_BOOKING_STATUSES }),
    }).select("_id eventDate status gigId serviceId").lean().exec() as Promise<BookingRecord[]>,
  ]);
  const rules = rulesFromRecord(ruleRecord);
  return { rules, blockedRecords, bookings, ...computeAvailability(rules, blockedRecords, bookings, range) };
}

function computeAvailability(
  rules: ReturnType<typeof rulesFromRecord>,
  blockedRecords: BlockedRecord[],
  bookings: { eventDate: string }[],
  range: DateRange,
) {
  const countByDate = new Map<string, number>();
  for (const booking of bookings) countByDate.set(booking.eventDate, (countByDate.get(booking.eventDate) ?? 0) + 1);
  const allDates = Array.from({ length: calendarDayDistance(range.from, range.to) + 1 }, (_, index) => addCalendarDays(range.from, index));
  const dates = allDates.map((date) => {
    const result = isDateBookable({
      date,
      now: new Date(),
      rules,
      blockedDates: blockedRecords,
      confirmedBookingsOnDate: countByDate.get(date) ?? 0,
    });
    return result.ok ? { date, available: true } : { date, available: false, reason: result.reason };
  });
  return { dates };
}

export async function getMyAvailability(user: AuthenticatedUser, range: DateRange) {
  assertRange(range);
  const profile = await ownedArtist(user);
  const data = await availabilityData(profile._id, new Types.ObjectId(user.id), range);
  const gigIds = data.bookings.flatMap((booking) => booking.gigId ? [booking.gigId] : []);
  const serviceIds = data.bookings.flatMap((booking) => booking.serviceId ? [booking.serviceId] : []);
  const [gigs, services] = await Promise.all([
    GigModel.find({ _id: trusted({ $in: gigIds }) }).select("title").lean().exec(),
    ServiceModel.find({ _id: trusted({ $in: serviceIds }) }).select("title").lean().exec(),
  ]);
  const titles = new Map<string, string>([
    ...gigs.map((gig) => [String(gig._id), gig.title] as [string, string]),
    ...services.map((service) => [String(service._id), service.title] as [string, string]),
  ]);
  return {
    rules: data.rules,
    dates: data.dates,
    blockedDates: data.blockedRecords.map(({ date, reason, note }) => ({
      date,
      reason,
      ...(note ? { note } : {}),
    })),
    bookings: data.bookings.map((booking) => ({
      id: String(booking._id),
      date: booking.eventDate,
      title: (booking.gigId && titles.get(String(booking.gigId)))
        || (booking.serviceId && titles.get(String(booking.serviceId)))
        || "Event booking",
      status: booking.status,
    })),
  };
}

export async function saveAvailabilityRules(
  user: AuthenticatedUser,
  input: { weekly: { day: number; available: boolean }[]; leadTimeDays: number; maxBookingsPerDay: number },
) {
  const profile = await ownedArtist(user);
  await AvailabilityRuleModel.findOneAndUpdate(
    { artistId: profile._id },
    { $set: { weekly: input.weekly, leadTimeDays: input.leadTimeDays, maxBookingsPerDay: input.maxBookingsPerDay } },
    { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
  ).exec();
  return { saved: true };
}

export async function blockDates(
  user: AuthenticatedUser,
  input: { dates: string[]; reason?: string },
) {
  const profile = await ownedArtist(user);
  const dates = [...new Set(input.dates)];
  const activeBookings = await BookingModel.find({
    artistId: new Types.ObjectId(user.id),
    eventDate: trusted({ $in: dates }),
    status: trusted({ $in: LIVE_BOOKING_STATUSES }),
  }).select("eventDate").lean().exec();
  if (activeBookings.length) {
    throw new DomainError("conflict", `A booking already holds ${activeBookings[0].eventDate}; it can't be manually blocked.`);
  }
  const protectedBlocks = await BlockedDateModel.find({
    artistId: profile._id,
    date: trusted({ $in: dates }),
    reason: trusted({ $in: ["booking", "hold"] }),
  }).select("date").lean().exec();
  if (protectedBlocks.length) {
    throw new DomainError("conflict", `A booking or hold already blocks ${protectedBlocks[0].date}.`);
  }
  await Promise.all(dates.map((date) => BlockedDateModel.updateOne(
    { artistId: profile._id, date, reason: "manual" },
    { $setOnInsert: { artistId: profile._id, date, reason: "manual", note: input.reason ?? "" } },
    { upsert: true, runValidators: true },
  ).exec()));
  return { blocked: dates };
}

export async function unblockDates(user: AuthenticatedUser, dates: string[]) {
  const profile = await ownedArtist(user);
  const uniqueDates = [...new Set(dates)];
  const protectedBlock = await BlockedDateModel.findOne({
    artistId: profile._id,
    date: trusted({ $in: uniqueDates }),
    reason: trusted({ $in: ["booking", "hold"] }),
  }).select("date").lean().exec();
  if (protectedBlock) {
    throw new DomainError("forbidden", `The ${protectedBlock.reason} block on ${protectedBlock.date} can't be removed manually.`);
  }
  await BlockedDateModel.deleteMany({
    artistId: profile._id,
    date: trusted({ $in: uniqueDates }),
    reason: "manual",
  }).exec();
  return { unblocked: uniqueDates };
}

/** Calendars are public and change slowly: a minute is long enough to save the database and short enough to trust. */
const PUBLIC_AVAILABILITY_TTL_MS = 60_000;
const PUBLIC_AVAILABILITY_MAX = 500;
const publicAvailabilityCache = new Map<string, { at: number; value: { dates: { date: string; available: boolean }[] } }>();

/** Any change anyone makes may move a date, so every write empties it. Reads refill it at once. */
export function clearPublicAvailabilityCache(): void {
  publicAvailabilityCache.clear();
}

type PublicDates = { dates: { date: string; available: boolean }[] };

/**
 * Several artists' calendars for one range, with the profile, owner, rules, blocked dates and
 * bookings of all of them read in one command (one operation, however many artists). Artists who
 * are not published are left out of the answer. Each answer is kept for a minute.
 */
export async function getPublicAvailabilityMany(
  slugs: string[],
  range: DateRange,
  now = new Date(),
): Promise<Map<string, PublicDates>> {
  assertRange(range);
  const answers = new Map<string, PublicDates>();
  const keyOf = (slug: string) => `${slug}:${range.from}:${range.to}:${istDateOnly(now)}`;
  const missing: string[] = [];
  for (const slug of new Set(slugs)) {
    const hit = publicAvailabilityCache.get(keyOf(slug));
    if (hit && now.valueOf() - hit.at < PUBLIC_AVAILABILITY_TTL_MS && now.valueOf() >= hit.at) answers.set(slug, hit.value);
    else missing.push(slug);
  }
  if (!missing.length) return answers;

  const rows = await ArtistProfileModel.aggregate<{
    slug: string;
    status: string;
    userRow: { status: string }[];
    ruleRow: Parameters<typeof rulesFromRecord>[0][];
    blockedRows: BlockedRecord[];
    bookingRows: BookingRecord[];
  }>([
    { $match: { slug: { $in: missing } } },
    { $project: { slug: 1, userId: 1, status: 1 } },
    { $lookup: { from: UserModel.collection.name, localField: "userId", foreignField: "_id", pipeline: [{ $project: { status: 1 } }], as: "userRow" } },
    { $lookup: { from: AvailabilityRuleModel.collection.name, localField: "_id", foreignField: "artistId", pipeline: [{ $project: { weekly: 1, leadTimeDays: 1, maxBookingsPerDay: 1 } }, { $limit: 1 }], as: "ruleRow" } },
    { $lookup: { from: BlockedDateModel.collection.name, localField: "_id", foreignField: "artistId", pipeline: [{ $match: { date: { $gte: range.from, $lte: range.to } } }, { $project: { date: 1, reason: 1, note: 1 } }], as: "blockedRows" } },
    { $lookup: { from: BookingModel.collection.name, localField: "userId", foreignField: "artistId", pipeline: [{ $match: { eventDate: { $gte: range.from, $lte: range.to }, status: { $in: [...LIVE_BOOKING_STATUSES] } } }, { $project: { eventDate: 1 } }], as: "bookingRows" } },
  ]).exec();
  const today = istDateOnly(now);
  for (const row of rows) {
    if (row.status !== "published" || row.userRow[0]?.status !== "active") continue;
    const data = computeAvailability(rulesFromRecord(row.ruleRow[0] ?? null), row.blockedRows, row.bookingRows, range);
    const value: PublicDates = {
      dates: data.dates.map((item) => item.date < today ? { date: item.date, available: false } : { date: item.date, available: item.available }),
    };
    if (publicAvailabilityCache.size >= PUBLIC_AVAILABILITY_MAX) publicAvailabilityCache.delete(publicAvailabilityCache.keys().next().value as string);
    publicAvailabilityCache.set(keyOf(row.slug), { at: now.valueOf(), value });
    answers.set(row.slug, value);
  }
  return answers;
}

export async function getPublicAvailability(slug: string, range: DateRange, now = new Date()): Promise<PublicDates> {
  const answer = (await getPublicAvailabilityMany([slug], range, now)).get(slug);
  if (!answer) throw new DomainError("not_found", "This artist profile isn't available.");
  return answer;
}

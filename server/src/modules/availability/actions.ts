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
  return { rules, blockedRecords, bookings, dates };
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

export async function getPublicAvailability(slug: string, range: DateRange, now = new Date()) {
  assertRange(range);
  const profile = await ArtistProfileModel.findOne({ slug }).select("_id userId status").lean().exec();
  if (!profile || profile.status !== "published" || !(await UserModel.exists({ _id: profile.userId, status: "active" }))) {
    throw new DomainError("not_found", "This artist profile isn't available.");
  }
  const data = await availabilityData(profile._id, profile.userId, range);
  const today = istDateOnly(now);
  return {
    dates: data.dates.map((item) => {
      if (item.date < today) return { date: item.date, available: false };
      return { date: item.date, available: item.available };
    }),
  };
}

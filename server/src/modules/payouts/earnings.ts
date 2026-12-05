import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import {
  EARNINGS_GROUP_STATUSES,
  istMonthStart,
  summariseEarnings,
  type PayoutStatus,
} from "../../../../src/domain/payouts";
import type { EarningsFilters, EarningsLedgerPage, EarningsRow, EarningsSummaryResult } from "../../../../src/services/backend/types";
import { istDateTimeToDate } from "../../../../src/domain/availability";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import { ArtistProfileModel, BookingModel, GigModel, InquiryModel, PayoutModel } from "../../models/Marketplace";
import { UserModel } from "../../models/User";

/**
 * An artist's own payouts, always filtered by their user id. Every query has a date floor and uses
 * the {artistId, createdAt} index.
 */

const PAGE_SIZE = 25;
const RANGE_YEARS = 5;

function earliest(now: Date): Date {
  const from = new Date(now);
  from.setUTCFullYear(from.getUTCFullYear() - RANGE_YEARS);
  return from;
}

export async function getEarningsSummary(user: AuthenticatedUser, now = new Date()): Promise<EarningsSummaryResult> {
  const since = earliest(now);
  const rows = await PayoutModel.aggregate<{ _id: { status: PayoutStatus; thisMonth: boolean }; amountPaise: number }>([
    { $match: { artistId: new Types.ObjectId(user.id), createdAt: { $gte: since } } },
    { $group: { _id: { status: "$status", thisMonth: { $gte: ["$createdAt", istMonthStart(now)] } }, amountPaise: { $sum: "$amountPaise" } } },
  ]).exec();
  return {
    ...summariseEarnings(rows.map((row) => ({ ...row._id, amountPaise: row.amountPaise }))),
    since: since.toISOString(),
  };
}

type PayoutRow = {
  _id: Types.ObjectId;
  bookingId: Types.ObjectId;
  amountPaise: number;
  status: PayoutStatus;
  createdAt: Date;
  releaseAfter: Date | null;
  paidAt: Date | null;
  utr: string;
};

/** One batch of lookups for a page of payouts. */
async function describePayouts(payouts: PayoutRow[]): Promise<EarningsRow[]> {
  const bookings = await BookingModel.find({ _id: trusted({ $in: payouts.map((payout) => payout.bookingId) }) })
    .select("clientId gigId inquiryId eventDate city feeSnapshot")
    .lean()
    .exec();
  const [users, gigs, inquiries] = await Promise.all([
    UserModel.find({ _id: trusted({ $in: bookings.map((booking) => booking.clientId) }) }).select("name").lean().exec(),
    GigModel.find({ _id: trusted({ $in: bookings.map((booking) => booking.gigId).filter(Boolean) }) }).select("title").lean().exec(),
    InquiryModel.find({ _id: trusted({ $in: bookings.map((booking) => booking.inquiryId).filter(Boolean) }) }).select("eventTitle").lean().exec(),
  ]);
  const byId = new Map(bookings.map((booking) => [String(booking._id), booking]));
  const names = new Map(users.map((user) => [String(user._id), String(user.name)]));
  const titles = new Map<string, string>([
    ...gigs.map((gig) => [String(gig._id), String(gig.title)] as const),
    ...inquiries.map((inquiry) => [String(inquiry._id), String(inquiry.eventTitle)] as const),
  ]);
  return payouts.map((payout) => {
    const booking = byId.get(String(payout.bookingId));
    return {
      payoutId: String(payout._id),
      bookingId: String(payout.bookingId),
      eventTitle: titles.get(String(booking?.gigId)) ?? titles.get(String(booking?.inquiryId)) ?? "Marketplace booking",
      eventDate: String(booking?.eventDate ?? ""),
      city: String(booking?.city ?? ""),
      clientName: names.get(String(booking?.clientId)) ?? "Cultgig member",
      agreedPaise: Number(booking?.feeSnapshot?.agreedPaise ?? 0),
      commissionPaise: Number(booking?.feeSnapshot?.artistCommissionPaise ?? 0),
      receivePaise: payout.amountPaise,
      status: payout.status,
      bookedAt: payout.createdAt.toISOString(),
      releaseAfter: payout.releaseAfter?.toISOString() ?? null,
      paidAt: payout.paidAt?.toISOString() ?? null,
      utr: payout.utr,
    };
  });
}

export async function listEarnings(user: AuthenticatedUser, filters: EarningsFilters = {}, now = new Date()): Promise<EarningsLedgerPage> {
  const floor = earliest(now);
  const from = filters.from ? istDateTimeToDate(filters.from, "00:00") : floor;
  const range: Record<string, Date> = trusted({ $gte: from > floor ? from : floor });
  if (filters.to) range.$lt = trusted(new Date(istDateTimeToDate(filters.to, "00:00").valueOf() + 24 * 60 * 60 * 1_000));
  const conditions: Record<string, unknown>[] = [{ artistId: new Types.ObjectId(user.id), createdAt: range }];
  if (filters.group) conditions.push({ status: trusted({ $in: EARNINGS_GROUP_STATUSES[filters.group] }) });
  if (filters.cursor) {
    const match = /^(\d{1,15})_([a-f\d]{24})$/i.exec(filters.cursor);
    if (!match) throw new DomainError("invalid_input", "That page link is no longer valid.");
    const at = new Date(Number(match[1]));
    conditions.push({ $or: [{ createdAt: trusted({ $lt: at }) }, { createdAt: at, _id: trusted({ $lt: new Types.ObjectId(match[2]) }) }] });
  }
  const found = await PayoutModel.find({ $and: conditions })
    .sort({ createdAt: -1, _id: -1 })
    .limit(PAGE_SIZE + 1)
    .lean<PayoutRow[]>()
    .exec();
  const page = found.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return {
    items: await describePayouts(page),
    nextCursor: found.length > PAGE_SIZE && last ? `${last.createdAt.valueOf()}_${String(last._id)}` : null,
  };
}

/** Another artist's booking answers exactly like one that doesn't exist. */
export async function getCommissionStatement(user: AuthenticatedUser, bookingId: string): Promise<EarningsRow & { artistName: string }> {
  const payout = await PayoutModel.findOne({ bookingId: new Types.ObjectId(bookingId), artistId: new Types.ObjectId(user.id) })
    .lean<PayoutRow>()
    .exec();
  if (!payout) throw new DomainError("not_found", "Statement not found.");
  const [[row], profile] = await Promise.all([
    describePayouts([payout]),
    ArtistProfileModel.findOne({ userId: new Types.ObjectId(user.id) }).select("displayName").lean().exec(),
  ]);
  return { ...row!, artistName: String(profile?.displayName ?? "") };
}

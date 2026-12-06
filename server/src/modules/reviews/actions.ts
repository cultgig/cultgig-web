import { trusted } from "../../lib/db";
import { Types, type ClientSession } from "mongoose";
import {
  addRating,
  assertRating,
  canWriteReply,
  publicReviewText,
  removeRating,
  REPLY_TEXT_MAX,
  REPORT_REASON_MAX,
  REVIEW_PAGE_SIZE,
  REVIEW_TEXT_MAX,
  SHOWN_REVIEW_STATUSES,
  type RatingTotals,
} from "../../../../src/domain/reviews";
import type { ArtistReviewsPage, ClientReviewPage, MyReview, ReviewCursor } from "../../../../src/services/backend/types";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import { ArtistProfileModel, BookingModel, ReportModel, ReviewModel } from "../../models/Marketplace";
import { inTransaction } from "../bookings/lifecycle";
import { notify } from "../notifications";

export const REVIEW_REPORT_REASON = "Review reported by artist";

interface ReviewRow {
  _id: Types.ObjectId;
  rating: number;
  text: string;
  artistReply: string;
  artistRepliedAt: Date | null;
  status: string;
  createdAt: Date;
}

/** Newest first, resuming after the cursor. */
export function reviewsAfter(cursor?: ReviewCursor) {
  if (!cursor) return {};
  const createdAt = new Date(cursor.createdAt);
  return { $or: [{ createdAt: trusted({ $lt: createdAt }) }, { createdAt, _id: trusted({ $lt: new Types.ObjectId(cursor.id) }) }] };
}

/** Moves the artist's average by one review, inside the same transaction as the review itself. */
export async function shiftRating(
  artistUserId: unknown,
  rating: number,
  direction: "add" | "remove",
  session: ClientSession,
): Promise<void> {
  const profile = await ArtistProfileModel.findOne({ userId: artistUserId })
    .select("ratingAvg ratingCount")
    .session(session)
    .lean<RatingTotals & { _id: Types.ObjectId }>()
    .exec();
  if (!profile) throw new DomainError("not_found", "This artist profile isn't available.");
  const totals = (direction === "add" ? addRating : removeRating)(profile, rating);
  await ArtistProfileModel.updateOne({ _id: profile._id }, { $set: totals }, { session }).exec();
}

export async function submitReview(
  user: AuthenticatedUser,
  input: { bookingId: string; rating: number; text: string },
): Promise<{ reviewId: string; masked: boolean }> {
  assertRating(input.rating);
  const { text, masked } = publicReviewText(input.text, REVIEW_TEXT_MAX);
  const duplicate = () => new DomainError("duplicate", "You've already reviewed this booking.");
  const created = await inTransaction(async (session) => {
    const booking = await BookingModel.findOne({ _id: new Types.ObjectId(input.bookingId), clientId: new Types.ObjectId(user.id) })
      .select("artistId status")
      .session(session)
      .lean<{ _id: Types.ObjectId; artistId: Types.ObjectId; status: string }>()
      .exec();
    if (!booking) throw new DomainError("not_found", "Booking not found.");
    if (booking.status !== "completed") {
      throw new DomainError("invalid_transition", "You can review once the booking is completed.");
    }
    if (await ReviewModel.exists({ bookingId: booking._id }).session(session)) throw duplicate();
    const [review] = await ReviewModel.create(
      [{ bookingId: booking._id, artistId: booking.artistId, clientId: new Types.ObjectId(user.id), rating: input.rating, text }],
      { session },
    );
    await shiftRating(booking.artistId, input.rating, "add", session);
    return { reviewId: String(review._id), artistId: String(booking.artistId) };
  }).catch((error: unknown) => {
    if ((error as { code?: unknown }).code === 11000) throw duplicate();
    throw error;
  });

  await notify({
    userId: created.artistId,
    type: "review_received",
    title: "New review",
    body: `A client rated you ${input.rating} out of 5.`,
    link: "/artist/reviews",
    dedupeKey: `review:${created.reviewId}`,
  });
  return { reviewId: created.reviewId, masked };
}

function toMyReview(row: ReviewRow): MyReview {
  return {
    id: String(row._id),
    reviewerName: "Verified client",
    rating: row.rating,
    text: row.text,
    createdAt: row.createdAt.toISOString(),
    reply: row.artistReply,
    repliedAt: row.artistRepliedAt?.toISOString() ?? null,
    reported: row.status === "reported",
  };
}

export async function listMyReviews(user: AuthenticatedUser, cursor?: ReviewCursor): Promise<ArtistReviewsPage> {
  const artistId = new Types.ObjectId(user.id);
  const [profile, rows] = await Promise.all([
    ArtistProfileModel.findOne({ userId: artistId }).select("ratingAvg ratingCount").lean<RatingTotals>().exec(),
    ReviewModel.find({ artistId, status: trusted({ $in: SHOWN_REVIEW_STATUSES }), ...reviewsAfter(cursor) })
      .select("rating text artistReply artistRepliedAt status createdAt")
      .sort({ createdAt: -1, _id: -1 })
      .limit(REVIEW_PAGE_SIZE + 1)
      .lean<ReviewRow[]>()
      .exec(),
  ]);
  const page = rows.slice(0, REVIEW_PAGE_SIZE);
  const last = page.at(-1);
  return {
    ratingAvg: profile?.ratingAvg ?? 0,
    ratingCount: profile?.ratingCount ?? 0,
    items: page.map(toMyReview),
    nextCursor: rows.length > page.length && last ? { createdAt: last.createdAt.toISOString(), id: String(last._id) } : null,
  };
}

export async function listMyClientReviews(user: AuthenticatedUser, cursor?: ReviewCursor): Promise<ClientReviewPage> {
  const clientId = new Types.ObjectId(user.id);
  const rows = await ReviewModel.find({
    clientId,
    status: trusted({ $in: SHOWN_REVIEW_STATUSES }),
    ...reviewsAfter(cursor),
  })
    .select("bookingId artistId rating text artistReply artistRepliedAt createdAt")
    .sort({ createdAt: -1, _id: -1 })
    .limit(REVIEW_PAGE_SIZE + 1)
    .lean<{
      _id: Types.ObjectId;
      bookingId: Types.ObjectId;
      artistId: Types.ObjectId;
      rating: number;
      text: string;
      artistReply: string;
      artistRepliedAt: Date | null;
      createdAt: Date;
    }[]>()
    .exec();
  const page = rows.slice(0, REVIEW_PAGE_SIZE);
  const artistIds = [...new Set(page.map((row) => String(row.artistId)))].map((id) => new Types.ObjectId(id));
  const profiles = await ArtistProfileModel.find({ userId: trusted({ $in: artistIds }) })
    .select("userId displayName slug")
    .lean<{ userId: Types.ObjectId; displayName: string; slug: string }[]>()
    .exec();
  const profilesByUserId = new Map(profiles.map((profile) => [String(profile.userId), profile]));
  const last = page.at(-1);
  return {
    items: page.map((row) => {
      const profile = profilesByUserId.get(String(row.artistId));
      return {
        id: String(row._id),
        bookingId: String(row.bookingId),
        artistName: profile?.displayName ?? "Artist",
        artistSlug: profile?.slug ?? "",
        rating: row.rating,
        text: row.text,
        reply: row.artistReply,
        repliedAt: row.artistRepliedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      };
    }),
    nextCursor: rows.length > page.length && last
      ? { createdAt: last.createdAt.toISOString(), id: String(last._id) }
      : null,
  };
}

/** Someone else's review looks the same as one that doesn't exist. */
async function ownReview(user: AuthenticatedUser, reviewId: string, session: ClientSession) {
  const review = await ReviewModel.findOne({
    _id: new Types.ObjectId(reviewId),
    artistId: new Types.ObjectId(user.id),
    status: trusted({ $in: SHOWN_REVIEW_STATUSES }),
  }).session(session).exec();
  if (!review) throw new DomainError("not_found", "Review not found.");
  return review;
}

export async function replyToReview(
  user: AuthenticatedUser,
  input: { reviewId: string; text: string },
  now = new Date(),
): Promise<MyReview> {
  const { text } = publicReviewText(input.text, REPLY_TEXT_MAX);
  if (!text) throw new DomainError("invalid_input", "Write your reply first.");
  return inTransaction(async (session) => {
    const review = await ownReview(user, input.reviewId, session);
    if (!canWriteReply(review.artistRepliedAt, now)) {
      throw new DomainError("invalid_transition", "A reply can only be edited for 24 hours after you post it.");
    }
    review.artistReply = text;
    review.artistRepliedAt ??= now;
    await review.save({ session });
    return toMyReview(review.toObject() as ReviewRow);
  });
}

/** Asks staff to look. The review stays public, and keeps counting, until they decide. */
export async function reportReview(
  user: AuthenticatedUser,
  input: { reviewId: string; reason: string },
): Promise<{ status: "reported" }> {
  const details = input.reason.trim();
  if (details.length < 5 || details.length > REPORT_REASON_MAX) {
    throw new DomainError("invalid_input", `Say what's wrong in 5 to ${REPORT_REASON_MAX} characters.`);
  }
  return inTransaction(async (session) => {
    const review = await ownReview(user, input.reviewId, session);
    const reporterId = new Types.ObjectId(user.id);
    const earlier = await ReportModel.findOne({ targetType: "review", targetId: review._id, reporterId })
      .select("status")
      .session(session)
      .lean<{ status: string }>()
      .exec();
    if (earlier?.status === "open") return { status: "reported" as const };
    if (earlier) throw new DomainError("conflict", "Our team has already looked at this review. Contact support if something has changed.");
    review.status = "reported";
    await review.save({ session });
    await ReportModel.create(
      [{ reporterId, targetType: "review", targetId: review._id, reason: REVIEW_REPORT_REASON, details }],
      { session },
    );
    return { status: "reported" as const };
  });
}

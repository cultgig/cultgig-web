import { trusted } from "../../lib/db";
import mongoose, { Types } from "mongoose";
import type {
  AdminChatFlag,
  AdminChatLine,
  AdminDispute,
  AdminDisputeRow,
  AdminHeldArtist,
  AdminPage,
  AdminQuota,
  AdminReport,
} from "../../../../src/services/backend/adminTypes";
import { env } from "../../config/env";
import { DomainError } from "../../lib/errors";
import { logger } from "../../lib/logger";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  ArtistProfileModel,
  AuditLogModel,
  BookingModel,
  ChatAbuseQueueModel,
  ConversationModel,
  DisputeModel,
  JobRunModel,
  MessageModel,
  MessageOriginalModel,
  PayoutModel,
  ReportModel,
  ReviewModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { bookingConversationFilter, inTransaction, type BookingDoc } from "../bookings/lifecycle";
import { configuredCloudinary, type MediaCloudinaryAdapter } from "../media/actions";
import { getDailyEmailQuota, notify } from "../notifications";
import { heldPayment } from "../payments/settle";
import { shiftRating } from "../reviews/actions";

/** The staff area's reads and writes. Callers are admins (see the registry); writes are audited. */

const PAGE_SIZE = 25;
const CHAT_LIMIT = 200;
const TATTOO_REASON = "tattoo_hygiene_review";

const oid = (id: string) => new Types.ObjectId(id);

async function audit(
  admin: AuthenticatedUser,
  action: string,
  targetType: string,
  targetId: Types.ObjectId | null,
  meta: Record<string, string | number | boolean> = {},
): Promise<void> {
  await AuditLogModel.create({ actorId: oid(admin.id), action, targetType, targetId, meta });
}

async function namesOf(ids: unknown[]): Promise<Map<string, string>> {
  const users = await UserModel.find({ _id: trusted({ $in: ids }) }).select("name").lean().exec();
  return new Map(users.map((user) => [String(user._id), String(user.name)]));
}

/** Oldest first, by id. */
function paged<Row extends { _id: unknown }, Item>(rows: Row[], items: Item[]): AdminPage<Item> {
  return { items, nextCursor: rows.length > PAGE_SIZE ? String(rows[PAGE_SIZE - 1]!._id) : null };
}

const afterId = (after?: string) => after ? { _id: trusted({ $gt: oid(after) }) } : {};

/* Disputes ---------------------------------------------------------- */

export async function listDisputes(after?: string): Promise<AdminPage<AdminDisputeRow>> {
  const rows = await BookingModel.find({ status: "disputed", ...afterId(after) })
    .sort({ _id: 1 })
    .limit(PAGE_SIZE + 1)
    .select("artistId clientId eventDate agreedPaise")
    .lean()
    .exec();
  const page = rows.slice(0, PAGE_SIZE);
  const [names, disputes] = await Promise.all([
    namesOf(page.flatMap((row) => [row.artistId, row.clientId])),
    DisputeModel.find({ bookingId: trusted({ $in: page.map((row) => row._id) }) }).select("bookingId reason").lean().exec(),
  ]);
  const reasons = new Map(disputes.map((dispute) => [String(dispute.bookingId), String(dispute.reason)]));
  return paged(rows, page.map((row) => ({
    bookingId: String(row._id),
    eventDate: String(row.eventDate),
    artistName: names.get(String(row.artistId)) ?? "",
    clientName: names.get(String(row.clientId)) ?? "",
    agreedPaise: Number(row.agreedPaise),
    reason: reasons.get(String(row._id)) ?? "Reported problem",
  })));
}

/** The latest messages of these conversations, with what was typed before masking. */
async function chatLines(conversationIds: unknown[], senderId?: Types.ObjectId): Promise<AdminChatLine[]> {
  const messages = (await MessageModel.find({ conversationId: trusted({ $in: conversationIds }), ...(senderId ? { senderId } : {}) })
    .sort({ _id: -1 })
    .limit(CHAT_LIMIT)
    .select("senderId body createdAt")
    .lean()
    .exec()).reverse();
  const [originals, names] = await Promise.all([
    MessageOriginalModel.find({ messageId: trusted({ $in: messages.map((message) => message._id) }) })
      .select("+body messageId")
      .lean()
      .exec(),
    namesOf(messages.map((message) => message.senderId).filter(Boolean)),
  ]);
  const typed = new Map(originals.map((original) => [String(original.messageId), String(original.body)]));
  return messages.map((message) => ({
    sender: message.senderId ? names.get(String(message.senderId)) ?? "Member" : "Cultgig",
    at: message.createdAt.toISOString(),
    body: String(message.body ?? ""),
    original: typed.get(String(message._id)) ?? null,
  }));
}

export async function getDispute(admin: AuthenticatedUser, bookingId: string): Promise<AdminDispute> {
  const booking: BookingDoc | null = await BookingModel.findById(oid(bookingId)).exec();
  if (!booking) throw new DomainError("not_found", "Booking not found.");
  const [dispute, reports, payout, held, conversations] = await Promise.all([
    DisputeModel.findOne({ bookingId: booking._id }).lean().exec(),
    ReportModel.find({ targetType: "booking", targetId: booking._id }).sort({ createdAt: 1 }).limit(20).lean().exec(),
    PayoutModel.findOne({ bookingId: booking._id }).select("amountPaise status").lean<{ amountPaise: number; status: string }>().exec(),
    heldPayment(booking._id),
    ConversationModel.find(bookingConversationFilter(booking)).select("_id").lean().exec(),
  ]);
  // Private messages are shown only for a booking someone has complained about.
  if (booking.status !== "disputed" && !dispute && !reports.length) {
    throw new DomainError("not_found", "There is no dispute or report on this booking.");
  }
  const statements = (dispute?.statements ?? []) as {
    userId: Types.ObjectId; role: "artist" | "client"; details: string; at: Date; evidence: { url: string }[];
  }[];
  const names = await namesOf([booking.artistId, booking.clientId, ...reports.map((report) => report.reporterId)]);
  await audit(admin, "dispute.viewed", "booking", booking._id);
  return {
    bookingId,
    status: String(booking.status),
    eventDate: String(booking.eventDate),
    city: String(booking.city),
    artistName: names.get(String(booking.artistId)) ?? "",
    clientName: names.get(String(booking.clientId)) ?? "",
    agreedPaise: Number(booking.agreedPaise),
    reason: String(dispute?.reason ?? "Reported problem"),
    money: {
      paidPaise: held ? Number(held.payment.capturedPaise || held.payment.amountPaise) : 0,
      refundablePaise: held?.refundablePaise ?? 0,
      artistPayoutPaise: payout?.amountPaise ?? Number(booking.feeSnapshot.artistPayoutPaise),
      payoutStatus: payout?.status ?? "none",
    },
    statements: statements.map((statement) => ({
      role: statement.role,
      name: names.get(String(statement.userId)) ?? "",
      details: statement.details,
      at: statement.at.toISOString(),
      evidence: statement.evidence.map((item) => item.url),
    })),
    reports: reports.map((report) => ({
      name: names.get(String(report.reporterId)) ?? "",
      details: String(report.details || report.reason),
      at: report.createdAt.toISOString(),
    })),
    chat: await chatLines(conversations.map((conversation) => conversation._id)),
  };
}

/* Reports and tattoo review ----------------------------------------- */

export async function listReports(queue: "reports" | "tattoo", after?: string): Promise<AdminPage<AdminReport>> {
  const rows = await ReportModel.find({
    status: "open",
    reason: queue === "tattoo" ? TATTOO_REASON : trusted({ $ne: TATTOO_REASON }),
    ...afterId(after),
  }).sort({ _id: 1 }).limit(PAGE_SIZE + 1).lean().exec();
  const page = rows.slice(0, PAGE_SIZE);
  // A reported message is shown as the other person saw it, never the unmasked original.
  const messages = await MessageModel.find({ _id: trusted({ $in: page.filter((row) => row.targetType === "message").map((row) => row.targetId) }) })
    .select("senderId body")
    .lean<{ _id: Types.ObjectId; senderId: Types.ObjectId; body: string }[]>()
    .exec();
  const messagesById = new Map(messages.map((message) => [String(message._id), message]));
  const [names, profiles, reviews] = await Promise.all([
    namesOf([
      ...page.map((row) => row.reporterId),
      ...messages.map((message) => message.senderId),
      ...page.filter((row) => row.targetType === "user").map((row) => row.targetId),
    ]),
    ArtistProfileModel.find({ _id: trusted({ $in: page.filter((row) => row.targetType === "artist_profile").map((row) => row.targetId) }) })
      .select("displayName slug")
      .lean()
      .exec(),
    ReviewModel.find({ _id: trusted({ $in: page.filter((row) => row.targetType === "review").map((row) => row.targetId) }) })
      .select("rating text artistReply")
      .lean<{ _id: Types.ObjectId; rating: number; text: string; artistReply: string }[]>()
      .exec(),
  ]);
  const reviewsById = new Map(reviews.map((review) => [String(review._id), review]));
  const byId = new Map(profiles.map((profile) => [String(profile._id), profile]));
  return paged(rows, page.map((row) => ({
    reportId: String(row._id),
    reporterName: names.get(String(row.reporterId)) ?? "",
    targetType: String(row.targetType),
    targetId: String(row.targetId),
    review: reviewsById.has(String(row.targetId))
      ? (({ rating, text, artistReply }) => ({ rating, text, reply: artistReply }))(reviewsById.get(String(row.targetId))!)
      : null,
    reason: String(row.reason),
    details: String(row.details ?? ""),
    at: row.createdAt.toISOString(),
    userName: row.targetType === "user" ? names.get(String(row.targetId)) ?? null : null,
    message: messagesById.has(String(row.targetId))
      ? (({ senderId, body }) => ({ senderName: names.get(String(senderId)) ?? "", body }))(messagesById.get(String(row.targetId))!)
      : null,
    artistName: byId.get(String(row.targetId))?.displayName ?? null,
    artistSlug: byId.get(String(row.targetId))?.slug ?? null,
  })));
}

async function closeReport(admin: AuthenticatedUser, reportId: string, action: string, meta: Record<string, string | boolean> = {}) {
  const report = await ReportModel.findOneAndUpdate(
    { _id: oid(reportId), status: "open" },
    { $set: { status: "resolved", resolvedBy: oid(admin.id) } },
    { returnDocument: "after" },
  ).lean<{ _id: Types.ObjectId; targetType: string; targetId: Types.ObjectId }>().exec();
  if (!report) throw new DomainError("conflict", "That report is already closed.");
  await audit(admin, action, "report", report._id, { targetType: report.targetType, ...meta });
  return report;
}

export async function resolveReport(admin: AuthenticatedUser, reportId: string): Promise<{ resolved: true }> {
  if (await ReportModel.exists({ _id: oid(reportId), targetType: "review", status: "open" })) {
    throw new DomainError("invalid_input", "Decide whether to keep or hide the review.");
  }
  const report = await closeReport(admin, reportId, "report.resolved");
  // A client's report froze the payout; let the next job run look again.
  if (report.targetType === "booking") {
    await PayoutModel.updateOne({ bookingId: report.targetId, status: "releasable" }, { $set: { nextAttemptAt: null } }).exec();
  }
  return { resolved: true };
}

/** Only staff can hide a review. The average moves in the same transaction. */
export async function decideReview(admin: AuthenticatedUser, reportId: string, hide: boolean): Promise<{ hidden: boolean }> {
  await inTransaction(async (session) => {
    const report = await ReportModel.findOneAndUpdate(
      { _id: oid(reportId), targetType: "review", status: "open" },
      { $set: { status: "resolved", resolvedBy: oid(admin.id) } },
      { returnDocument: "after", session },
    ).lean<{ targetId: Types.ObjectId }>().exec();
    if (!report) throw new DomainError("conflict", "That report is already closed.");
    const review = await ReviewModel.findById(report.targetId).session(session).exec();
    if (!review) throw new DomainError("not_found", "Review not found.");
    if (review.status !== "hidden") {
      review.status = hide ? "hidden" : "visible";
      await review.save({ session });
      if (hide) await shiftRating(review.artistId, review.rating, "remove", session);
    }
    await AuditLogModel.create(
      [{ actorId: oid(admin.id), action: "review.decided", targetType: "review", targetId: review._id, meta: { hide } }],
      { session },
    );
  });
  return { hidden: hide };
}

export async function reviewTattooProfile(admin: AuthenticatedUser, reportId: string, approve: boolean): Promise<{ approved: boolean }> {
  const open = await ReportModel.exists({ _id: oid(reportId), reason: TATTOO_REASON, status: "open" });
  if (!open) throw new DomainError("conflict", "That review is already closed.");
  const report = await closeReport(admin, reportId, "tattoo.reviewed", { approve });
  if (!approve) {
    const profile = await ArtistProfileModel.findOneAndUpdate(
      { _id: report.targetId },
      { $set: { status: "paused", staffHold: true, publishedAt: null } },
    ).select("userId").lean<{ userId: Types.ObjectId }>().exec();
    if (profile) {
      await notify({
        userId: String(profile.userId),
        type: "profile_action_needed",
        title: "Your profile needs changes",
        body: "We couldn't approve your tattoo hygiene details. Contact Cultgig support.",
        link: "/support",
      });
    }
  }
  return { approved: approve };
}

/* Flagged chats ------------------------------------------------------ */

export async function listChatFlags(after?: string): Promise<AdminPage<AdminChatFlag>> {
  const rows = await ChatAbuseQueueModel.find({ status: "open", ...afterId(after) })
    .sort({ _id: 1 })
    .limit(PAGE_SIZE + 1)
    .lean()
    .exec();
  const page = rows.slice(0, PAGE_SIZE);
  const names = await namesOf(page.map((row) => row.userId));
  return paged(rows, page.map((row) => ({
    flagId: String(row._id),
    conversationId: String(row.conversationId),
    userName: names.get(String(row.userId)) ?? "",
    strikeCount: Number(row.strikeCount),
    at: row.createdAt.toISOString(),
  })));
}

/** Only the flagged person's messages, not the other side's. */
export async function getChatFlag(admin: AuthenticatedUser, flagId: string): Promise<AdminChatLine[]> {
  const flag = await ChatAbuseQueueModel.findById(oid(flagId)).lean().exec();
  if (!flag) throw new DomainError("not_found", "Flag not found.");
  await audit(admin, "chat.flag.viewed", "conversation", flag.conversationId as Types.ObjectId, { flagId });
  return chatLines([flag.conversationId], flag.userId as Types.ObjectId);
}

export async function resolveChatFlag(admin: AuthenticatedUser, flagId: string): Promise<{ resolved: true }> {
  const result = await ChatAbuseQueueModel.updateOne({ _id: oid(flagId), status: "open" }, { $set: { status: "reviewed" } }).exec();
  if (!result.modifiedCount) throw new DomainError("conflict", "That flag is already reviewed.");
  await audit(admin, "chat.flag.reviewed", "chat_flag", oid(flagId));
  return { resolved: true };
}

/* Paused and suspended artists --------------------------------------- */

export async function listHeldArtists(after?: string): Promise<AdminPage<AdminHeldArtist>> {
  const rows = await ArtistProfileModel.find({ status: trusted({ $in: ["paused", "suspended"] }), ...afterId(after) })
    .sort({ _id: 1 })
    .limit(PAGE_SIZE + 1)
    .select("userId displayName slug status staffHold")
    .lean()
    .exec();
  const page = rows.slice(0, PAGE_SIZE);
  const users = await UserModel.find({ _id: trusted({ $in: page.map((row) => row.userId) }) }).select("strikes").lean().exec();
  const strikes = new Map(users.map((user) => [String(user._id), Number(user.strikes ?? 0)]));
  return paged(rows, page.map((row) => ({
    artistUserId: String(row.userId),
    name: String(row.displayName),
    slug: String(row.slug),
    status: String(row.status),
    staffHold: Boolean(row.staffHold),
    strikes: strikes.get(String(row.userId)) ?? 0,
  })));
}

/** Restoring lifts the hold; the artist publishes again themselves. */
export async function setArtistHold(
  admin: AuthenticatedUser,
  artistUserId: string,
  action: "suspend" | "restore",
): Promise<{ status: "paused" | "suspended" }> {
  const status = action === "suspend" ? "suspended" : "paused";
  const profile = await ArtistProfileModel.findOneAndUpdate(
    { userId: oid(artistUserId) },
    { $set: { status, staffHold: action === "suspend", publishedAt: null } },
  ).select("_id").lean<{ _id: Types.ObjectId }>().exec();
  if (!profile) throw new DomainError("not_found", "That artist has no profile.");
  await audit(admin, `artist.${action}`, "artist_profile", profile._id);
  await notify({
    userId: artistUserId,
    type: "profile_action_needed",
    title: action === "suspend" ? "Your profile has been suspended" : "Your profile review is complete",
    body: action === "suspend" ? "Contact Cultgig support." : "You can publish your profile again.",
    link: action === "suspend" ? "/support" : "/artist/profile",
  });
  return { status };
}

/* Quota dashboard ---------------------------------------------------- */

async function databaseSize(): Promise<AdminQuota["database"]> {
  try {
    const stats = await mongoose.connection.db!.stats();
    return { dataBytes: Number(stats.dataSize), indexBytes: Number(stats.indexSize), storageBytes: Number(stats.storageSize) };
  } catch (error) {
    // Some shared database tiers refuse dbStats.
    logger.warn({ error: error instanceof Error ? error.message : "Unknown error" }, "Could not read database size.");
    return null;
  }
}

/** Cloudinary's documented blocks, plus `credits` if the account's plan reports it. */
async function mediaUsage(adapter?: MediaCloudinaryAdapter): Promise<AdminQuota["media"]> {
  try {
    // Never reach the real service from tests.
    const source = adapter ?? (env.NODE_ENV === "test" ? undefined : configuredCloudinary());
    if (!source?.usage) return null;
    const usage = await source.usage() as Record<string, { usage?: unknown; limit?: unknown; used_percent?: unknown } | undefined>;
    return ["credits", "storage", "bandwidth", "transformations"].flatMap((name) => {
      const block = usage[name];
      if (typeof block?.usage !== "number") return [];
      return [{
        name,
        used: block.usage,
        limit: typeof block.limit === "number" ? block.limit : null,
        usedPercent: typeof block.used_percent === "number" ? block.used_percent : null,
      }];
    });
  } catch {
    logger.warn("Could not read media usage.");
    return null;
  }
}

export async function getQuota(adapter?: MediaCloudinaryAdapter): Promise<AdminQuota> {
  const [email, database, media, run] = await Promise.all([
    getDailyEmailQuota(),
    databaseSize(),
    mediaUsage(adapter),
    JobRunModel.findOne({ name: "runDueJobs" }).lean<{ ranAt: Date; summary: Record<string, number | "failed"> }>().exec(),
  ]);
  return {
    email,
    database,
    media,
    lastJobRun: run ? { ranAt: run.ranAt.toISOString(), summary: run.summary } : null,
  };
}

import { trusted } from "../../lib/db";
import { invalidateDashboard } from "../dashboard/cache";
import { Resend } from "resend";
import { Types, type ClientSession } from "mongoose";
import { istDateOnly } from "../../../../src/domain/availability";
import { notificationMilestone } from "../../../../src/domain/milestones";
import { scoreGigMatch } from "../../../../src/domain/gigs";
import { maskPreBookingMessage } from "../../../../src/domain/masking";
import { DomainError } from "../../lib/errors";
import { env } from "../../config/env";
import { logger } from "../../lib/logger";
import {
  ArtistProfileModel,
  BookingModel,
  EmailDeliveryModel,
  EmailLogModel,
  GigModel,
  NotificationModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import type { AuthenticatedUser } from "../../middleware/auth";
import type { MarketplaceNotification } from "../../../../src/types/marketplace";

export const EMAIL_DAILY_LIMIT = 90;

export const EMAIL_NOTIFICATION_TYPES = [
  "offer_received",
  "offer_countered",
  "offer_accepted",
  "booking_confirmed",
  "payment_receipt",
  "event_reminder",
  "payout_paid",
  "dispute_opened",
  "support_ticket",
] as const;

export type NotificationType =
  | typeof EMAIL_NOTIFICATION_TYPES[number]
  | "gig_matches_digest"
  | "application_shortlisted"
  | "application_received"
  | "offer_expiring"
  | "payment_confirmed"
  | "completion_requested"
  | "payout_released"
  | "review_received"
  | "review_reminder"
  | "gig_expiring"
  | "dispute_update"
  | "profile_published"
  | "profile_action_needed"
  | "message"
  | "application"
  | "booking"
  | "system";

export interface NotifyInput {
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  link?: string;
  dedupeKey?: string;
  email?: boolean;
  session?: ClientSession;
}

export interface RenderedNotificationEmail {
  subject: string;
  html: string;
  text: string;
}

type EmailSender = (message: {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}) => Promise<void>;

let testEmailSender: EmailSender | null = null;
let disableAutoDispatchForTests = false;

function escaped(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character] ?? character);
}

function safeEmailText(value: string): string {
  return maskPreBookingMessage(value).body.replace(/[\r\n]+/g, " ").trim();
}

function safeInternalLink(link: string | undefined, appUrl: string): string {
  const fallback = new URL("/notifications", appUrl);
  if (!link?.startsWith("/")) return fallback.toString();
  const target = new URL(link, appUrl);
  // "//other.example" and "/\\other.example" both resolve to another host.
  return (target.origin === fallback.origin ? target : fallback).toString();
}

export function renderNotificationEmail(input: {
  title: string;
  body: string;
  link?: string;
  appUrl: string;
  grievanceEmail?: string;
}): RenderedNotificationEmail {
  const title = safeEmailText(input.title).slice(0, 160);
  const body = safeEmailText(input.body).slice(0, 1_000);
  const actionUrl = safeInternalLink(input.link, input.appUrl);
  const supportUrl = new URL("/support", input.appUrl).toString();
  const grievanceContact = input.grievanceEmail?.trim().replace(/[\r\n]+/g, " ").slice(0, 200) || "Cultgig Support";
  const subject = title || "A new Cultgig notification";
  const text = `${body}\n\nView details: ${actionUrl}\n\nNeed help? Contact ${grievanceContact}: ${supportUrl}`;
  const html = [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>',
    '<body style="margin:0;background:#f7f7f8;font-family:Arial,sans-serif;color:#202124">',
    '<main style="max-width:560px;margin:32px auto;padding:24px;background:#fff;border:1px solid #e6e6e8;border-radius:12px">',
    '<p style="margin:0 0 24px;font-size:20px;font-weight:700">Cultgig</p>',
    `<h1 style="font-size:20px;line-height:1.35">${escaped(title)}</h1>`,
    `<p style="font-size:16px;line-height:1.6">${escaped(body)}</p>`,
    `<p style="margin:28px 0"><a href="${escaped(actionUrl)}" style="display:inline-block;padding:12px 18px;background:#5b3cc4;color:#fff;text-decoration:none;border-radius:8px">View notification</a></p>`,
    `<footer style="padding-top:16px;border-top:1px solid #e6e6e8;font-size:13px;color:#666">Need help? Contact ${escaped(grievanceContact)} at <a href="${escaped(supportUrl)}">Cultgig Support</a>.</footer>`,
    "</main></body></html>",
  ].join("");
  return { subject, html, text };
}

export function setNotificationEmailSenderForTests(sender: EmailSender | null): void {
  testEmailSender = sender;
}

export function setNotificationEmailAutoDispatchForTests(disabled: boolean): void {
  disableAutoDispatchForTests = disabled;
}

export async function reserveDailyEmailSlot(day: string): Promise<boolean> {
  await EmailLogModel.updateOne(
    { day },
    { $setOnInsert: { day, count: 0 } },
    { upsert: true },
  ).exec().catch((error: unknown) => {
    if (typeof error !== "object" || error === null || !("code" in error) || error.code !== 11000) throw error;
  });
  const reserved = await EmailLogModel.findOneAndUpdate(
    { day, count: trusted({ $lt: EMAIL_DAILY_LIMIT }) },
    { $inc: { count: 1 } },
    { returnDocument: "after" },
  ).lean().exec();
  return Boolean(reserved);
}

async function sendEmail(message: Parameters<EmailSender>[0]): Promise<void> {
  if (testEmailSender) return testEmailSender(message);
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) throw new Error("Email delivery is not configured.");
  const result = await new Resend(env.RESEND_API_KEY).emails.send(message);
  if (result.error) throw new Error(result.error.message);
}

async function markDelivery(
  deliveryId: Types.ObjectId,
  update: { status: "sent" | "skipped" | "failed"; attempts?: number; lastError?: string },
): Promise<void> {
  await EmailDeliveryModel.updateOne({ _id: deliveryId }, { $set: update }).exec();
}

export async function processNotificationEmail(deliveryId: string): Promise<void> {
  if (!Types.ObjectId.isValid(deliveryId)) return;
  let claimed;
  try {
    claimed = await EmailDeliveryModel.findOneAndUpdate(
      { _id: new Types.ObjectId(deliveryId), status: "pending" },
      { $set: { status: "sending" } },
      { returnDocument: "after" },
    ).lean().exec();
  } catch (error) {
    logger.error({ deliveryId, error: error instanceof Error ? error.message : "Email queue unavailable." }, "Could not claim notification email.");
    return;
  }
  if (!claimed) return;

  try {
    const notification = await NotificationModel.findById(claimed.notificationId).lean().exec();
    if (!notification) {
      await markDelivery(claimed._id, { status: "skipped" });
      return;
    }
    const user = await UserModel.findById(notification.userId).select("email notificationPrefs status").lean().exec();
    if (!user || user.status !== "active" || !user.email) {
      await markDelivery(claimed._id, { status: "skipped" });
      return;
    }
    if (notification.type === "event_reminder" && user.notificationPrefs?.eventReminderEmail === false) {
      await markDelivery(claimed._id, { status: "skipped" });
      return;
    }
    if ((!env.RESEND_API_KEY || !env.EMAIL_FROM) && !testEmailSender) {
      await markDelivery(claimed._id, { status: "skipped" });
      return;
    }

    const day = istDateOnly(new Date());
    if (!await reserveDailyEmailSlot(day)) {
      logger.warn({ day, limit: EMAIL_DAILY_LIMIT }, "Daily email quota reached; in-app notification was retained.");
      await markDelivery(claimed._id, { status: "skipped" });
      return;
    }

    const template = renderNotificationEmail({
      title: notification.title,
      body: notification.body,
      link: notification.link,
      appUrl: env.APP_URL,
      grievanceEmail: env.GRIEVANCE_EMAIL,
    });
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        await sendEmail({
          from: env.EMAIL_FROM ?? "Cultgig Test <test@example.test>",
          to: user.email,
          ...template,
        });
        await markDelivery(claimed._id, { status: "sent", attempts: attempt });
        return;
      } catch {
        if (attempt === 2) {
          logger.error({ deliveryId, attempts: 2, error: "Email provider failed." }, "Notification email delivery failed.");
          await markDelivery(claimed._id, { status: "failed", attempts: 2, lastError: "Email provider failed." });
          return;
        }
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 200) : "Email delivery failed.";
    logger.error({ deliveryId, error: message }, "Notification email processing failed.");
    try {
      await markDelivery(claimed._id, { status: "failed", lastError: "Email delivery failed." });
    } catch (markError) {
      logger.error({
        deliveryId,
        error: markError instanceof Error ? markError.message : "Email queue update failed.",
      }, "Could not record notification email failure.");
    }
  }
}

export async function processPendingNotificationEmails(limit = 100): Promise<number> {
  const pending = await EmailDeliveryModel.find({ status: "pending" })
    .sort({ createdAt: 1, _id: 1 })
    .limit(Math.min(Math.max(limit, 1), 500))
    .select("_id")
    .lean()
    .exec();
  for (const delivery of pending) await processNotificationEmail(String(delivery._id));
  return pending.length;
}

export async function getDailyEmailQuota(now = new Date()): Promise<{ day: string; count: number; limit: number }> {
  const day = istDateOnly(now);
  const record = await EmailLogModel.findOne({ day }).select("count").lean().exec();
  return { day, count: record?.count ?? 0, limit: EMAIL_DAILY_LIMIT };
}

function notificationKind(type: string): MarketplaceNotification["kind"] {
  if (type === "application_shortlisted") return "shortlist";
  if (type === "gig_matches_digest" || type === "application" || type === "application_received") return "application";
  if (type === "offer_received") return "proposal";
  if (type === "offer_countered") return "counter_offer";
  if (type === "offer_accepted") return "offer_accepted";
  if (type === "offer_rejected") return "offer_rejected";
  if (type === "booking_confirmed" || type === "completion_requested" || type === "dispute_update" || type === "booking") return "booking";
  if (type === "payout_paid" || type === "payout_released" || type === "payment" || type === "payment_receipt" || type === "payment_confirmed") return "payment";
  if (type === "event_reminder" || type === "offer_expiring" || type === "gig_expiring" || type === "reminder") return "reminder";
  if (type === "review_received" || type === "review_reminder" || type === "review") return "review";
  if (type === "shortlist") return "shortlist";
  if (type === "message") return "message";
  return "system";
}

export async function listNotifications(
  user: AuthenticatedUser,
  options: { unreadOnly?: boolean; limit?: number } = {},
): Promise<MarketplaceNotification[]> {
  const query = {
    userId: new Types.ObjectId(user.id),
    ...(options.unreadOnly ? { readAt: null } : {}),
  };
  const notifications = await NotificationModel.find(query)
    .sort({ createdAt: -1, _id: -1 })
    .limit(Math.min(Math.max(options.limit ?? 100, 1), 100))
    .lean()
    .exec();
  return notifications.map((notification) => ({
    id: String(notification._id),
    userId: user.clerkUserId,
    kind: notificationKind(notification.type),
    milestone: notificationMilestone(notification.type),
    title: notification.title,
    detail: notification.body,
    path: notification.link,
    read: Boolean(notification.readAt),
    createdAt: notification.createdAt.toISOString(),
  }));
}

export async function markNotificationRead(user: AuthenticatedUser, notificationId: string): Promise<{ marked: true }> {
  const result = await NotificationModel.updateOne(
    { _id: new Types.ObjectId(notificationId), userId: new Types.ObjectId(user.id) },
    { $set: { readAt: new Date() } },
  ).exec();
  if (!result.matchedCount) throw new DomainError("not_found", "Notification not found.");
  return { marked: true };
}

export async function markAllRead(user: AuthenticatedUser): Promise<{ marked: number }> {
  const result = await NotificationModel.updateMany(
    { userId: new Types.ObjectId(user.id), readAt: null },
    { $set: { readAt: new Date() } },
  ).exec();
  return { marked: result.modifiedCount };
}

export async function updateNotificationPrefs(
  user: AuthenticatedUser,
  patch: { eventReminderEmail: boolean },
): Promise<{ updated: true }> {
  const result = await UserModel.updateOne(
    { _id: new Types.ObjectId(user.id), status: "active" },
    { $set: { "notificationPrefs.eventReminderEmail": patch.eventReminderEmail } },
    { runValidators: true },
  ).exec();
  if (!result.matchedCount) throw new DomainError("not_found", "Account not found.");
  return { updated: true };
}

export async function queueDueEventReminders(now = new Date()): Promise<number> {
  const startsAfter = new Date(now.valueOf() + 47 * 60 * 60 * 1_000);
  const startsBefore = new Date(now.valueOf() + 49 * 60 * 60 * 1_000);
  const bookings = await BookingModel.find({
    status: "confirmed",
    eventStartsAt: trusted({ $gte: startsAfter, $lt: startsBefore }),
  }).select("_id artistId clientId eventDate city").sort({ eventStartsAt: 1, _id: 1 }).limit(500).lean().exec();
  const participantIds = [...new Set(bookings.flatMap((booking) => [String(booking.artistId), String(booking.clientId)]))]
    .map((id) => new Types.ObjectId(id));
  const activeUsers = await UserModel.find({ _id: trusted({ $in: participantIds }), status: "active" })
    .select("_id")
    .lean()
    .exec();
  const activeUserIds = new Set(activeUsers.map((user) => String(user._id)));
  let queued = 0;
  for (const booking of bookings) {
    for (const userId of new Set([String(booking.artistId), String(booking.clientId)])) {
      if (!activeUserIds.has(userId)) continue;
      const result = await notify({
        userId,
        type: "event_reminder",
        title: "Your event is in 48 hours",
        body: `Confirmed booking on ${booking.eventDate} in ${booking.city}.`,
        link: `/bookings/${String(booking._id)}`,
        dedupeKey: `booking:${String(booking._id)}:event-reminder:${userId}`,
      });
      if (result.created) queued += 1;
    }
  }
  return queued;
}

export async function queueDueReviewReminders(now = new Date()): Promise<number> {
  const completedBefore = new Date(now.valueOf() - 24 * 60 * 60 * 1_000);
  const bookings = await BookingModel.aggregate<{ _id: Types.ObjectId; clientId: Types.ObjectId }>([
    { $match: { status: "completed", completedAt: trusted({ $lte: completedBefore }) } },
    {
      $lookup: {
        from: "reviews",
        localField: "_id",
        foreignField: "bookingId",
        as: "reviews",
      },
    },
    { $match: { "reviews.0": { $exists: false } } },
    { $sort: { completedAt: 1, _id: 1 } },
    { $limit: 500 },
    { $project: { clientId: 1 } },
  ]).exec();
  if (!bookings.length) return 0;
  const userIds = [...new Set(bookings.map((booking) => String(booking.clientId)))].map((id) => new Types.ObjectId(id));
  const activeUsers = await UserModel.find({ _id: trusted({ $in: userIds }), status: "active" })
    .select("_id")
    .lean()
    .exec();
  const activeIds = new Set(activeUsers.map((user) => String(user._id)));
  let queued = 0;
  for (const booking of bookings) {
    const clientId = String(booking.clientId);
    if (!activeIds.has(clientId)) continue;
    const result = await notify({
      userId: clientId,
      type: "review_reminder",
      title: "Share your experience",
      body: "Your booking is complete. Leave a review to help other clients choose an artist.",
      link: `/bookings/${String(booking._id)}`,
      dedupeKey: `review-reminder:${String(booking._id)}`,
      email: false,
    });
    if (result.created) queued += 1;
  }
  return queued;
}

export async function queueDailyGigMatchDigests(now = new Date()): Promise<number> {
  const day = istDateOnly(now);
  const gigs = await GigModel.find({
    status: "open",
    expiresAt: trusted({ $gt: now }),
    eventDate: trusted({ $gte: day }),
    $or: [
      { publishedAt: trusted({ $gte: new Date(now.valueOf() - 24 * 60 * 60 * 1_000) }) },
      { publishedAt: null, createdAt: trusted({ $gte: new Date(now.valueOf() - 24 * 60 * 60 * 1_000) }) },
    ],
  }).select("clientId category secondaryCategories city budgetMinPaise budgetMaxPaise").sort({ publishedAt: -1, createdAt: -1 }).limit(1_000).lean().exec();
  if (!gigs.length) return 0;
  const profiles = await ArtistProfileModel.find({ status: "published" })
    .select("_id userId primaryCategory secondaryCategories city serviceCities quickAnswers")
    .sort({ createdAt: -1 })
    .limit(2_000)
    .lean()
    .exec();
  if (!profiles.length) return 0;
  const users = await UserModel.find({
    _id: trusted({ $in: profiles.map((profile) => profile.userId) }),
    status: "active",
  }).select("_id").lean().exec();
  const activeUsers = new Set(users.map((user) => String(user._id)));
  let queued = 0;
  for (const profile of profiles) {
    const userId = String(profile.userId);
    if (!activeUsers.has(userId)) continue;
    const answers = profile.quickAnswers && typeof profile.quickAnswers === "object"
      ? profile.quickAnswers as Record<string, unknown>
      : {};
    const typicalPriceBand = typeof answers.typicalPriceBand === "string" ? answers.typicalPriceBand : null;
    const artist = {
      primaryCategory: profile.primaryCategory,
      secondaryCategories: profile.secondaryCategories ?? [],
      city: profile.city,
      serviceCities: profile.serviceCities ?? [],
      quickAnswers: answers,
      typicalPriceBand,
    };
    const matches = gigs.filter((gig) => String(gig.clientId) !== userId && [
      gig.category,
      ...(gig.secondaryCategories ?? []),
    ].some((category) => scoreGigMatch({
      category,
      city: gig.city,
      eventType: category,
      budgetMinPaise: gig.budgetMinPaise ?? null,
      budgetMaxPaise: gig.budgetMaxPaise ?? null,
    }, artist).score > 0)).length;
    if (!matches) continue;
    const result = await notify({
      userId,
      type: "gig_matches_digest",
      title: `${matches} new ${matches === 1 ? "gig matches" : "gigs match"} you`,
      body: `${matches} new gig${matches === 1 ? "" : "s"} match your profile. Browse the latest opportunities.`,
      link: "/artist/gigs",
      dedupeKey: `gig-matches-digest:${day}`,
      email: false,
    });
    if (result.created) queued += 1;
  }
  return queued;
}

export async function notify(input: NotifyInput): Promise<{ id: string; created: boolean }> {
  if (!Types.ObjectId.isValid(input.userId)) {
    throw new DomainError("invalid_input", "A valid notification recipient is required.");
  }
  const userId = new Types.ObjectId(input.userId);
  // Nearly every change that matters to someone else tells them, including webhooks and jobs.
  invalidateDashboard(input.userId);
  const notificationData = {
    userId,
    type: input.type,
    title: input.title.trim().slice(0, 160),
    body: input.body.trim().slice(0, 1_000),
    link: input.link?.startsWith("/") && !input.link.startsWith("//") ? input.link.slice(0, 2_048) : "",
    ...(input.dedupeKey ? { dedupeKey: input.dedupeKey.slice(0, 200) } : {}),
  };
  if (!notificationData.title || !notificationData.body) {
    throw new DomainError("invalid_input", "Notification title and body are required.");
  }

  let notificationId: Types.ObjectId;
  let created: boolean;
  if (input.dedupeKey) {
    const filter = { userId, dedupeKey: input.dedupeKey.slice(0, 200) };
    const result = await NotificationModel.updateOne(
      filter,
      { $setOnInsert: notificationData },
      { upsert: true, session: input.session },
    ).exec();
    created = result.upsertedCount === 1;
    const notification = await NotificationModel.findOne(filter)
      .select("_id")
      .session(input.session ?? null)
      .lean()
      .exec();
    if (!notification) throw new DomainError("internal_error", "Notification could not be saved.");
    notificationId = notification._id;
  } else {
    const [notification] = await NotificationModel.create([notificationData], { session: input.session });
    notificationId = notification!._id;
    created = true;
  }

  if (!created) return { id: String(notificationId), created: false };
  const isEmailType = EMAIL_NOTIFICATION_TYPES.includes(input.type as typeof EMAIL_NOTIFICATION_TYPES[number]);
  const isTransactionalEmail = isEmailType && input.type !== "event_reminder";
  if (isEmailType && (isTransactionalEmail || input.email !== false)) {
    const [delivery] = await EmailDeliveryModel.create(
      [{ notificationId }],
      { session: input.session },
    );
    if (!input.session && !disableAutoDispatchForTests) {
      setImmediate(() => void processNotificationEmail(String(delivery!._id)));
    }
  }
  return { id: String(notificationId), created: true };
}

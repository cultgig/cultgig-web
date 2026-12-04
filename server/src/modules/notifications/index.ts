import { Resend } from "resend";
import { Types, type ClientSession } from "mongoose";
import { istDateOnly } from "../../../../src/domain/availability";
import { maskPreBookingMessage } from "../../../../src/domain/masking";
import { DomainError } from "../../lib/errors";
import { env } from "../../config/env";
import { logger } from "../../lib/logger";
import {
  EmailDeliveryModel,
  EmailLogModel,
  NotificationModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";

export const EMAIL_DAILY_LIMIT = 90;

export const EMAIL_NOTIFICATION_TYPES = [
  "offer_received",
  "offer_countered",
  "offer_accepted",
  "booking_confirmed",
  "event_reminder",
  "payout_paid",
  "dispute_opened",
] as const;

export type NotificationType =
  | typeof EMAIL_NOTIFICATION_TYPES[number]
  | "gig_matches_digest"
  | "application_shortlisted"
  | "offer_expiring"
  | "completion_requested"
  | "payout_released"
  | "review_received"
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
  if (!link || !link.startsWith("/") || link.startsWith("//")) return new URL("/notifications", appUrl).toString();
  return new URL(link, appUrl).toString();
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
  const grievanceContact = input.grievanceEmail?.trim() || "Cultgig Support";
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
    { day, count: { $lt: EMAIL_DAILY_LIMIT } },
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
  const claimed = await EmailDeliveryModel.findOneAndUpdate(
    { _id: new Types.ObjectId(deliveryId), status: "pending" },
    { $set: { status: "sending" } },
    { returnDocument: "after" },
  ).lean().exec();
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
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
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
    let lastError: unknown;
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        await sendEmail({
          from: env.EMAIL_FROM,
          to: user.email,
          ...template,
        });
        await markDelivery(claimed._id, { status: "sent", attempts: attempt });
        return;
      } catch (error) {
        lastError = error;
      }
    }
    const message = lastError instanceof Error ? lastError.message.slice(0, 200) : "Email provider failed.";
    logger.error({ deliveryId, attempts: 2, error: message }, "Notification email delivery failed.");
    await markDelivery(claimed._id, { status: "failed", attempts: 2, lastError: message });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 200) : "Email delivery failed.";
    logger.error({ deliveryId, error: message }, "Notification email processing failed.");
    await markDelivery(claimed._id, { status: "failed", lastError: message });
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

export async function notify(input: NotifyInput): Promise<{ id: string; created: boolean }> {
  if (!Types.ObjectId.isValid(input.userId)) {
    throw new DomainError("invalid_input", "A valid notification recipient is required.");
  }
  const userId = new Types.ObjectId(input.userId);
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
  if (EMAIL_NOTIFICATION_TYPES.includes(input.type as typeof EMAIL_NOTIFICATION_TYPES[number]) && input.email !== false) {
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

import { trusted } from "../../lib/db";
import { startSession, Types, type ClientSession } from "mongoose";
import {
  CHAT_MASK_STRIKE_LIMIT,
  maskMessage,
} from "../../../../src/domain/masking";
import type { ChatMessagePage, ChatConversationListItem } from "../../../../src/services/backend/types";
import type { ChatMessage, MarketplaceRole } from "../../../../src/types/marketplace";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  ApplicationModel,
  BookingModel,
  ChatAbuseQueueModel,
  ConversationModel,
  GigModel,
  InquiryModel,
  MediaAssetModel,
  MessageModel,
  MessageOriginalModel,
  ReportModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { notify } from "../notifications";
import { assertNotBlocked } from "../safety/blocks";
import { mediaUrl } from "../../../../src/domain/mediaUrl";
import { env } from "../../config/env";

const MASK_WINDOW_MS = 24 * 60 * 60 * 1_000;
const SEND_WINDOW_MS = 60 * 1_000;
const SENDS_PER_WINDOW = 30;
const COOLDOWN_MS = 60 * 60 * 1_000;
const sendWindows = new Map<string, number[]>();

interface SendMessageInput {
  conversationId: string;
  body: string;
  attachmentIds: string[];
}

async function inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}

function enforceSendRate(userId: string, now: Date): void {
  const cutoff = now.valueOf() - SEND_WINDOW_MS;
  const recent = (sendWindows.get(userId) ?? []).filter((timestamp) => timestamp > cutoff);
  if (recent.length >= SENDS_PER_WINDOW) {
    sendWindows.set(userId, recent);
    throw new DomainError("rate_limited", "You can send up to 30 messages per minute. Please wait a moment.");
  }
  recent.push(now.valueOf());
  sendWindows.set(userId, recent);
  if (sendWindows.size > 10_000) {
    for (const [key, timestamps] of sendWindows) {
      if (!timestamps.some((timestamp) => timestamp > cutoff)) sendWindows.delete(key);
    }
  }
}

function numberInMap(value: unknown, key: string): number {
  if (value instanceof Map) return Number(value.get(key) ?? 0);
  if (value && typeof value === "object") return Number((value as Record<string, unknown>)[key] ?? 0);
  return 0;
}

function toMessage(doc: Record<string, unknown>, viewer: AuthenticatedUser): ChatMessage {
  const sender = Array.isArray(doc.sender) ? (doc.sender[0] as Record<string, unknown> | undefined) : undefined;
  const senderId = doc.senderId ? String(doc.senderId) : null;
  const kind = doc.kind === "system" || doc.system === true ? "system" : "user";
  const senderRole = kind === "system"
    ? "system"
    : sender?.activeRole === "artist" || sender?.activeRole === "client"
      ? sender.activeRole
      : senderId === viewer.id
        ? viewer.activeRole ?? (viewer.roles.includes("artist") ? "artist" : "client")
        : viewer.activeRole === "artist" ? "client" : "artist";
  const createdAt = doc.createdAt instanceof Date ? doc.createdAt.toISOString() : String(doc.createdAt ?? "");
  const rawFlags = doc.flags && typeof doc.flags === "object" ? doc.flags as Record<string, unknown> : {};
  return {
    id: String(doc._id),
    conversationId: String(doc.conversationId),
    senderUserId: senderId && sender ? String(sender.clerkUserId) : null,
    senderRole: senderRole as MarketplaceRole | "system",
    senderName: typeof sender?.name === "string" ? sender.name : "Cultgig",
    body: String(doc.body ?? ""),
    flags: {
      masked: rawFlags.masked === true,
      reason: Array.isArray(rawFlags.reason) ? rawFlags.reason.filter((flag): flag is string => typeof flag === "string") : [],
    },
    kind,
    attachments: Array.isArray(doc.attachments) ? doc.attachments as ChatMessage["attachments"] : [],
    proposalId: null,
    createdAt,
  };
}

export async function listConversations(user: AuthenticatedUser): Promise<ChatConversationListItem[]> {
  const userId = new Types.ObjectId(user.id);
  const conversations = await ConversationModel.find({ participants: userId })
    .sort({ lastMessageAt: -1, _id: -1 })
    .limit(100)
    .select("participants context lastMessageAt lastMessagePreview unread contactsUnlocked")
    .lean()
    .exec();
  const otherIds = conversations.flatMap((conversation) =>
    conversation.participants.filter((participant: Types.ObjectId) => String(participant) !== user.id),
  );
  const users = otherIds.length
    ? await UserModel.find({ _id: trusted({ $in: otherIds }) }).select("_id name avatarUrl contactPhone").lean().exec()
    : [];
  const usersById = new Map(users.map((other) => [String(other._id), other]));
  const bookingIds = conversations
    .filter((conversation) => conversation.context.type === "booking")
    .map((conversation) => conversation.context.refId);
  const bookings = bookingIds.length
    ? await BookingModel.find({ _id: trusted({ $in: bookingIds }) }).select("_id gigId inquiryId eventDate").lean().exec()
    : [];
  const bookingsById = new Map(bookings.map((booking) => [String(booking._id), booking]));
  const gigIds = [
    ...conversations.filter((conversation) => conversation.context.type === "gig").map((conversation) => conversation.context.refId),
    ...bookings.flatMap((booking) => booking.gigId ? [booking.gigId] : []),
  ];
  const inquiryIds = [
    ...conversations.filter((conversation) => conversation.context.type === "inquiry").map((conversation) => conversation.context.refId),
    ...bookings.flatMap((booking) => booking.inquiryId ? [booking.inquiryId] : []),
  ];
  const [gigs, inquiries] = await Promise.all([
    gigIds.length ? GigModel.find({ _id: trusted({ $in: gigIds }) }).select("_id title").lean().exec() : [],
    inquiryIds.length ? InquiryModel.find({ _id: trusted({ $in: inquiryIds }) }).select("_id eventTitle").lean().exec() : [],
  ]);
  const gigTitles = new Map(gigs.map((gig) => [String(gig._id), gig.title]));
  const inquiryTitles = new Map(inquiries.map((inquiry) => [String(inquiry._id), inquiry.eventTitle]));
  return conversations.flatMap((conversation): ChatConversationListItem[] => {
    const otherId = conversation.participants.find((participant: Types.ObjectId) => String(participant) !== user.id);
    if (!otherId) return [];
    const other = usersById.get(String(otherId));
    const context = conversation.context;
    const refId = String(context.refId);
    const booking = context.type === "booking" ? bookingsById.get(refId) : undefined;
    const subject = context.type === "gig"
      ? gigTitles.get(refId)
      : context.type === "inquiry"
        ? inquiryTitles.get(refId)
        : booking?.gigId
          ? gigTitles.get(String(booking.gigId))
          : booking?.inquiryId
            ? inquiryTitles.get(String(booking.inquiryId))
            : booking?.eventDate
              ? `Event on ${booking.eventDate}`
              : undefined;
    return [{
      id: String(conversation._id),
      context: { type: context.type, refId },
      subject: subject || "Conversation",
      lastMessagePreview: conversation.lastMessagePreview,
      lastMessageAt: conversation.lastMessageAt?.toISOString() ?? null,
      unreadCount: numberInMap(conversation.unread, user.id),
      otherParticipant: {
        id: String(otherId),
        name: other?.name ?? "Cultgig user",
        avatarUrl: other?.avatarUrl ?? "",
      },
      contactsUnlocked: conversation.contactsUnlocked === true,
      ...(conversation.contactsUnlocked === true && other?.contactPhone ? { otherContactPhone: other.contactPhone } : {}),
    }];
  });
}

export async function getMessages(
  user: AuthenticatedUser,
  input: { conversationId: string; afterCursor?: string; limit?: number },
): Promise<ChatMessagePage> {
  const conversationId = new Types.ObjectId(input.conversationId);
  const afterCursor = input.afterCursor ? new Types.ObjectId(input.afterCursor) : null;
  const limit = input.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new DomainError("invalid_input", "Choose between 1 and 50 messages.");
  }
  const rows = await ConversationModel.aggregate<{
    items: Record<string, unknown>[];
  }>([
    { $match: { _id: conversationId, participants: new Types.ObjectId(user.id) } },
    { $project: { _id: 1 } },
    {
      $lookup: {
        from: MessageModel.collection.name,
        let: { conversationId: "$_id" },
        pipeline: [
          {
            $match: {
              ...(afterCursor ? { _id: { $gt: afterCursor } } : {}),
              $expr: { $eq: ["$conversationId", "$$conversationId"] },
            },
          },
          { $sort: { _id: afterCursor ? 1 : -1 } },
          { $limit: limit },
          {
            $lookup: {
              from: UserModel.collection.name,
              localField: "senderId",
              foreignField: "_id",
              pipeline: [{ $project: { clerkUserId: 1, name: 1, activeRole: 1 } }],
              as: "sender",
            },
          },
          {
            $project: {
              conversationId: 1,
              senderId: 1,
              system: 1,
              kind: 1,
              body: 1,
              flags: 1,
              attachments: 1,
              createdAt: 1,
              sender: 1,
            },
          },
        ],
        as: "items",
      },
    },
    { $project: { items: 1 } },
  ]).exec();
  if (!rows.length) throw new DomainError("not_found", "Conversation not found.");
  const docs = rows[0]!.items;
  if (!afterCursor) docs.reverse();
  const items = docs.map((doc) => toMessage(doc, user));
  return {
    items,
    nextCursor: items.at(-1)?.id ?? input.afterCursor ?? null,
  };
}

export async function sendMessage(
  user: AuthenticatedUser,
  input: SendMessageInput,
  now = new Date(),
): Promise<ChatMessage> {
  const original = input.body.trim();
  const attachmentIds = [...new Set(input.attachmentIds)];
  if (original.length > 1_000 || attachmentIds.length > 3) {
    throw new DomainError("invalid_input", "Messages can contain up to 1,000 characters and 3 images.");
  }
  if (!original && attachmentIds.length === 0) {
    throw new DomainError("invalid_input", "Write a message or attach an image.");
  }
  const userId = new Types.ObjectId(user.id);
  const conversation = await ConversationModel.findOne({
    _id: new Types.ObjectId(input.conversationId),
    participants: userId,
  }).select("_id contactsUnlocked sendCooldowns participants context").lean().exec();
  if (!conversation) throw new DomainError("not_found", "Conversation not found.");
  const otherId = conversation.participants.find((participant: Types.ObjectId) => String(participant) !== user.id);
  if (otherId) await assertNotBlocked(userId, otherId);
  const ownCooldown = conversation.sendCooldowns.find((cooldown: { userId: Types.ObjectId; until: Date }) => String(cooldown.userId) === user.id);
  if (ownCooldown && ownCooldown.until > now) {
    throw new DomainError("rate_limited", "Messaging is paused in this conversation. Try again after the cooldown.");
  }
  enforceSendRate(user.id, now);

  const assets = attachmentIds.length
    ? await MediaAssetModel.find({
      ownerId: userId,
      purpose: "chatImage",
      contextId: input.conversationId,
      publicId: trusted({ $in: attachmentIds }),
      status: "linked",
    }).select("publicId url").lean().exec()
    : [];
  if (assets.length !== attachmentIds.length || assets.some((asset) => !asset.url)) {
    throw new DomainError("forbidden", "Choose confirmed chat images from this conversation.");
  }
  const attachments = assets.map((asset) => ({
    publicId: asset.publicId,
    url: env.CLOUDINARY_CLOUD_NAME
      ? mediaUrl(asset.publicId, { kind: "image", w: 640 }, env.CLOUDINARY_CLOUD_NAME)
      : asset.url!,
    kind: "image" as const,
  }));
  const masked = maskMessage(original, { contactsUnlocked: conversation.contactsUnlocked === true });
  const safeBody = original ? masked.masked : "[Image]";

  const messageDoc = await inTransaction(async (session) => {
    const current = await ConversationModel.findOne({
      _id: conversation._id,
      participants: userId,
    }).session(session).exec();
    if (!current) throw new DomainError("not_found", "Conversation not found.");
    if (otherId) await assertNotBlocked(userId, otherId, session);
    const cooldown = current.sendCooldowns.find((item: { userId: Types.ObjectId; until: Date }) => String(item.userId) === user.id);
    if (cooldown && cooldown.until > now) {
      throw new DomainError("rate_limited", "Messaging is paused in this conversation. Try again after the cooldown.");
    }
    const cutoff = new Date(now.valueOf() - MASK_WINDOW_MS);
    const priorStrikes = masked.flags.length && original
      ? await MessageModel.countDocuments({
        senderId: userId,
        "flags.masked": true,
        createdAt: trusted({ $gte: cutoff }),
      }).session(session).exec()
      : 0;
    const [message] = await MessageModel.create([{
      conversationId: current._id,
      senderId: userId,
      kind: "user",
      body: safeBody,
      flags: { masked: Boolean(masked.flags.length && original), reason: masked.flags },
      attachments,
    }], { session });
    if (original) {
      await MessageOriginalModel.create([{ messageId: message!._id, body: original }], { session });
    }
    // Staff see every flagged message in the review queue. The reporter is the sender only because a report needs one.
    if (original && masked.flags.includes("payment_diversion")) {
      await ReportModel.create([{
        reporterId: userId,
        targetType: "message",
        targetId: message!._id,
        reason: "payment_diversion_detected",
        details: "Automatic: the message may ask to pay outside Cultgig.",
        automatic: true,
      }], { session });
    }

    const recipientId = current.participants.find((participant: Types.ObjectId) => String(participant) !== user.id);
    if (!recipientId) throw new DomainError("not_found", "Conversation recipient not found.");
    const update: Record<string, unknown> = {
      lastMessageAt: message!.createdAt,
      lastMessagePreview: safeBody.slice(0, 240),
    };
    const shouldCooldown = Boolean(masked.flags.length && original && priorStrikes >= CHAT_MASK_STRIKE_LIMIT);
    const cooldownUntil = new Date(now.valueOf() + COOLDOWN_MS);
    if (shouldCooldown) {
      update.sendCooldowns = [
        ...current.sendCooldowns.filter((item: { userId: Types.ObjectId; until: Date }) => String(item.userId) !== user.id),
        { userId, until: cooldownUntil },
      ];
    }
    await ConversationModel.updateOne(
      { _id: current._id, participants: userId },
      {
        $set: update,
        $inc: { [`unread.${String(recipientId)}`]: 1 },
      },
      { session },
    ).exec();

    if (current.context.type === "booking") {
      const booking = await BookingModel.findOne({
        _id: current.context.refId,
        clientId: userId,
      }).select("applicationId").session(session).lean().exec();
      if (booking?.applicationId) {
        await ApplicationModel.updateOne(
          { _id: booking.applicationId, status: trusted({ $in: ["submitted", "shortlisted"] }) },
          { $set: { status: "in_negotiation" } },
          { session },
        ).exec();
      }
    }

    if (shouldCooldown) {
      await ChatAbuseQueueModel.create([{
        conversationId: current._id,
        userId,
        strikeCount: priorStrikes + 1,
        cooldownUntil,
      }], { session });
      await notify({
        userId: String(userId),
        type: "system",
        title: "Keep contact and payment details in Cultgig",
        body: "Your message was masked. Messaging in this conversation is paused for one hour after repeated attempts.",
        link: `/messages/${String(current._id)}`,
        session,
      });
    }
    return message!;
  });

  const serialized = messageDoc.toObject() as unknown as Record<string, unknown>;
  serialized.sender = [{ clerkUserId: user.clerkUserId, name: "You", activeRole: user.activeRole }];
  return toMessage(serialized, user);
}

export async function markRead(user: AuthenticatedUser, conversationId: string): Promise<{ marked: true }> {
  const result = await ConversationModel.updateOne(
    { _id: new Types.ObjectId(conversationId), participants: new Types.ObjectId(user.id) },
    { $set: { [`unread.${user.id}`]: 0 } },
  ).exec();
  if (!result.matchedCount) throw new DomainError("not_found", "Conversation not found.");
  return { marked: true };
}

/** Called by booking confirmation flows; unlock and system message commit together. */
export async function unlockContactsForConfirmedBooking(bookingId: string, joined?: ClientSession): Promise<boolean> {
  const unlock = async (session: ClientSession): Promise<boolean> => {
    const booking = await BookingModel.findOne({
      _id: new Types.ObjectId(bookingId),
      status: "confirmed",
    }).session(session).lean().exec();
    if (!booking) throw new DomainError("invalid_transition", "Only a confirmed booking unlocks contacts.");
    const contextRefs = [
      booking._id,
      booking.gigId,
      booking.applicationId,
      booking.inquiryId,
    ].filter((reference): reference is Types.ObjectId => Boolean(reference));
    const conversation = await ConversationModel.findOne({
      participants: trusted({ $all: [booking.artistId, booking.clientId] }),
      "context.refId": trusted({ $in: contextRefs }),
    }).session(session).exec();
    if (!conversation || conversation.contactsUnlocked) return false;
    const now = new Date();
    const body = "Booking confirmed. Contact details are now unlocked.";
    const [message] = await MessageModel.create([{
      conversationId: conversation._id,
      kind: "system",
      system: true,
      body,
    }], { session });
    conversation.contactsUnlocked = true;
    conversation.lastMessageAt = message!.createdAt;
    conversation.lastMessagePreview = body;
    for (const participant of conversation.participants) {
      const currentCount = Number(conversation.unread.get(String(participant)) ?? 0);
      conversation.unread.set(String(participant), currentCount + 1);
    }
    await conversation.save({ session });
    return true;
  };
  return joined ? unlock(joined) : inTransaction(unlock);
}

export function resetChatSendRateLimitsForTests(): void {
  sendWindows.clear();
}

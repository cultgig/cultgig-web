import { Types } from "mongoose";
import { istDateOnly } from "../../../../src/domain/availability";
import { SHOWN_REVIEW_STATUSES } from "../../../../src/domain/reviews";
import { DAILY_REPORT_LIMIT, isReservedReportReason, type REPORT_TARGET_TYPES } from "../../../../src/domain/safety";
import { trusted } from "../../lib/db";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  ArtistProfileModel,
  BlockModel,
  BookingModel,
  ConversationModel,
  GigModel,
  MessageModel,
  ReportModel,
  ReportQuotaModel,
  ReviewModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";

type ReportTarget = (typeof REPORT_TARGET_TYPES)[number];

const isObjectId = (value: string) => /^[a-f\d]{24}$/i.test(value);
const missing = () => new DomainError("not_found", "We couldn't find what you're trying to report.");

async function upsertOnce(write: () => Promise<unknown>): Promise<void> {
  await write().catch((error: unknown) => { if ((error as { code?: number }).code !== 11000) throw error; });
}

/** Someone you already share a conversation with, by either of their ids. Strangers can't be probed. */
async function knownPerson(viewer: Types.ObjectId, userId: string): Promise<Types.ObjectId | null> {
  const person = await UserModel.findOne(isObjectId(userId) ? { _id: new Types.ObjectId(userId) } : { clerkUserId: userId })
    .select("_id").lean().exec();
  if (!person || String(person._id) === String(viewer)) return null;
  const shared = await ConversationModel.exists({ participants: trusted({ $all: [viewer, person._id] }) });
  return shared ? person._id as Types.ObjectId : null;
}

async function saveBlock(blockerId: Types.ObjectId, blockedId: Types.ObjectId): Promise<void> {
  const block = { blockerId, blockedId };
  await upsertOnce(() => BlockModel.updateOne(block, { $setOnInsert: block }, { upsert: true }).exec());
}

export async function blockUser(user: AuthenticatedUser, userId: string): Promise<{ blocked: true }> {
  const viewer = new Types.ObjectId(user.id);
  const target = await knownPerson(viewer, userId);
  if (!target) throw new DomainError("not_found", "We couldn't find that person.");
  await saveBlock(viewer, target);
  return { blocked: true };
}

export async function blockConversation(user: AuthenticatedUser, conversationId: string): Promise<{ blocked: true }> {
  const viewer = new Types.ObjectId(user.id);
  const conversation = await ConversationModel.findOne({ _id: new Types.ObjectId(conversationId), participants: viewer })
    .select("participants").lean().exec();
  const other = conversation?.participants.find((participant: Types.ObjectId) => String(participant) !== user.id);
  if (!other) throw new DomainError("not_found", "Conversation not found.");
  await saveBlock(viewer, other);
  return { blocked: true };
}

/** The id to store, only if the reporter can legitimately see the thing and it isn't their own. */
async function reportableTarget(viewer: Types.ObjectId, targetType: ReportTarget, targetId: string): Promise<Types.ObjectId> {
  if (targetType === "user") {
    const person = await knownPerson(viewer, targetId);
    if (!person) throw missing();
    return person;
  }
  if (!isObjectId(targetId)) throw missing();
  const id = new Types.ObjectId(targetId);
  const notMine = trusted({ $ne: viewer });
  const found = targetType === "profile"
    ? await ArtistProfileModel.exists({ _id: id, status: "published", userId: notMine })
    : targetType === "booking"
      ? await BookingModel.exists({ _id: id, $or: [{ clientId: viewer }, { artistId: viewer }] })
      : targetType === "gig"
      ? await GigModel.exists({ _id: id, status: trusted({ $ne: "draft" }), clientId: notMine })
      : targetType === "review"
        ? await ReviewModel.exists({
          _id: id,
          status: trusted({ $in: SHOWN_REVIEW_STATUSES }),
          $or: [
            { clientId: notMine },
            { clientId: viewer, artistId: trusted({ $ne: viewer }), artistReply: trusted({ $ne: "" }) },
          ],
        })
        : await reportableMessage(viewer, id);
  if (!found) throw missing();
  return id;
}

async function reportableMessage(viewer: Types.ObjectId, id: Types.ObjectId): Promise<boolean> {
  const message = await MessageModel.findOne({ _id: id, senderId: trusted({ $ne: viewer }) })
    .select("conversationId senderId").lean().exec();
  if (!message?.senderId) return false;
  return Boolean(await ConversationModel.exists({ _id: message.conversationId, participants: viewer }));
}

export async function createReport(
  user: AuthenticatedUser,
  input: { targetType: ReportTarget; targetId: string; reason: string; details: string },
  now = new Date(),
): Promise<{ reported: true }> {
  if (isReservedReportReason(input.reason)) throw new DomainError("invalid_input", "Choose a reason from the list.");
  const reporterId = new Types.ObjectId(user.id);
  const targetId = await reportableTarget(reporterId, input.targetType, input.targetId);
  // Profile reports share a name with the ones onboarding files.
  const targetType = input.targetType === "profile" ? "artist_profile" : input.targetType;
  // Reporting the same thing again while it is open adds nothing for staff and costs no quota.
  if (await ReportModel.exists({ reporterId, targetType, targetId, status: "open", automatic: trusted({ $ne: true }) })) {
    return { reported: true };
  }
  const quota = { userId: reporterId, day: istDateOnly(now) };
  await upsertOnce(() => ReportQuotaModel.updateOne(quota, { $setOnInsert: { ...quota, count: 0 } }, { upsert: true }).exec());
  const counted = await ReportQuotaModel.updateOne(
    { ...quota, count: trusted({ $lt: DAILY_REPORT_LIMIT }) },
    { $inc: { count: 1 } },
  ).exec();
  if (!counted.modifiedCount) {
    throw new DomainError("rate_limited", `You can send up to ${DAILY_REPORT_LIMIT} reports a day. For anything urgent, contact support.`);
  }
  await ReportModel.create({ reporterId, targetType, targetId, reason: input.reason, details: input.details });
  return { reported: true };
}

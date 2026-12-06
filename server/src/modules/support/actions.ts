import { Types } from "mongoose";
import { z } from "zod";
import { istDateOnly } from "../../../../src/domain/availability";
import { maskPreBookingMessage } from "../../../../src/domain/masking";
import type { AdminPage } from "../../../../src/services/backend/adminTypes";
import { env } from "../../config/env";
import { trusted } from "../../lib/db";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  AuditLogModel,
  BookingModel,
  SUPPORT_TICKET_CATEGORIES,
  SUPPORT_TICKET_STATUSES,
  SupportTicketModel,
  SupportTicketQuotaModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { notify } from "../notifications";

export const SUPPORT_TICKETS_PER_DAY = 5;
const ADMIN_NOTIFICATION_LIMIT = 10;
const PAGE_SIZE = 25;

export const supportTicketInput = z.object({
  subject: z.string().trim().min(5, "Add a subject of at least 5 characters.").max(120, "Keep the subject under 120 characters."),
  category: z.enum(SUPPORT_TICKET_CATEGORIES),
  message: z.string().trim().min(20, "Describe the problem in at least 20 characters.").max(2_000, "Keep the message under 2,000 characters."),
  bookingId: z.string().regex(/^[a-f\d]{24}$/i, "That booking reference isn't valid.").optional(),
}).strict();

const isDuplicateKey = (error: unknown) => typeof error === "object" && error !== null && "code" in error && error.code === 11000;

async function reserveDailySlot(userId: Types.ObjectId, day: string): Promise<boolean> {
  const filter = { userId, day };
  await SupportTicketQuotaModel.updateOne(filter, { $setOnInsert: { ...filter, count: 0 } }, { upsert: true })
    .exec()
    .catch((error: unknown) => { if (!isDuplicateKey(error)) throw error; });
  const reserved = await SupportTicketQuotaModel.updateOne(
    { ...filter, count: trusted({ $lt: SUPPORT_TICKETS_PER_DAY }) },
    { $inc: { count: 1 } },
  ).exec();
  return reserved.modifiedCount === 1;
}

async function notifyAdmins(ticketId: string, subject: string, category: string): Promise<void> {
  if (!env.ADMIN_USER_IDS.length) return;
  const admins = await UserModel.find({ clerkUserId: trusted({ $in: env.ADMIN_USER_IDS }), status: "active" })
    .select("_id")
    .limit(ADMIN_NOTIFICATION_LIMIT)
    .lean<{ _id: Types.ObjectId }[]>()
    .exec();
  for (const admin of admins) {
    // In-app always. The email goes out only while the daily email budget has room (see notify).
    await notify({
      userId: String(admin._id),
      type: "support_ticket",
      title: "New support request",
      body: `${category.replace("_", " ")}: ${subject}`,
      link: "/admin/support",
      dedupeKey: `support:${ticketId}:${admin._id}`,
    }).catch(() => undefined);
  }
}

export async function createSupportTicket(user: AuthenticatedUser, input: z.infer<typeof supportTicketInput>) {
  const userId = new Types.ObjectId(user.id);
  const role = user.activeRole ?? user.roles[0] ?? "client";
  let bookingId: Types.ObjectId | undefined;
  if (input.bookingId) {
    const booking = await BookingModel.findOne({
      _id: new Types.ObjectId(input.bookingId),
      $or: [{ clientId: userId }, { artistId: userId }],
    }).select("_id").lean().exec();
    // The same answer for "no such booking" and "someone else's booking".
    if (!booking) throw new DomainError("not_found", "We couldn't find that booking on your account.");
    bookingId = booking._id;
  }
  if (!await reserveDailySlot(userId, istDateOnly(new Date()))) {
    throw new DomainError("rate_limited", `You can send ${SUPPORT_TICKETS_PER_DAY} support requests a day. Try again tomorrow.`);
  }
  const message = maskPreBookingMessage(input.message);
  const subject = maskPreBookingMessage(input.subject);
  const ticket = await SupportTicketModel.create({
    userId,
    role,
    subject: subject.body.slice(0, 120),
    category: input.category,
    message: message.body,
    masked: message.masked || subject.masked,
    ...(bookingId ? { bookingId } : {}),
  });
  await notifyAdmins(String(ticket._id), ticket.subject, input.category);
  return {
    id: String(ticket._id),
    subject: ticket.subject,
    category: ticket.category,
    status: ticket.status,
    masked: ticket.masked,
    createdAt: ticket.createdAt.toISOString(),
  };
}

/* Staff queue ---------------------------------------------------------- */

export interface AdminSupportTicket {
  ticketId: string;
  at: string;
  status: "open" | "in_progress" | "resolved";
  category: string;
  role: string;
  subject: string;
  message: string;
  masked: boolean;
  bookingId: string | null;
  /** Staff reply here, by email. */
  userName: string;
  userEmail: string;
}

export async function listSupportTickets(
  status: "open" | "in_progress" | "resolved" | undefined,
  after?: string,
): Promise<AdminPage<AdminSupportTicket>> {
  const rows = await SupportTicketModel.find({
    status: status ?? trusted({ $ne: "resolved" }),
    ...(after && Types.ObjectId.isValid(after) ? { _id: trusted({ $gt: new Types.ObjectId(after) }) } : {}),
  }).sort({ _id: 1 }).limit(PAGE_SIZE + 1).lean().exec();
  const page = rows.slice(0, PAGE_SIZE);
  const users = await UserModel.find({ _id: trusted({ $in: page.map((row: { userId: unknown }) => row.userId) }) })
    .select("name email")
    .lean<{ _id: Types.ObjectId; name: string; email: string }[]>()
    .exec();
  const byId = new Map(users.map((user) => [String(user._id), user]));
  return {
    items: page.map((row: Record<string, any>) => ({
      ticketId: String(row._id),
      at: row.createdAt.toISOString(),
      status: row.status,
      category: row.category,
      role: row.role,
      subject: row.subject,
      message: row.message,
      masked: Boolean(row.masked),
      bookingId: row.bookingId ? String(row.bookingId) : null,
      userName: byId.get(String(row.userId))?.name ?? "",
      userEmail: byId.get(String(row.userId))?.email ?? "",
    })),
    nextCursor: rows.length > PAGE_SIZE ? String(page[page.length - 1]!._id) : null,
  };
}

export async function setSupportTicketStatus(admin: AuthenticatedUser, ticketId: string, status: (typeof SUPPORT_TICKET_STATUSES)[number]) {
  const result = await SupportTicketModel.updateOne({ _id: new Types.ObjectId(ticketId) }, { $set: { status } }).exec();
  if (!result.matchedCount) throw new DomainError("not_found", "That request no longer exists.");
  await AuditLogModel.create({ actorId: new Types.ObjectId(admin.id), action: "support.status", targetType: "support_ticket", targetId: new Types.ObjectId(ticketId), meta: { status } });
  return { ticketId, status };
}

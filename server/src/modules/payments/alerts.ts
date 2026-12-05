import { trusted } from "../../lib/db";
import type { ClientSession, Types } from "mongoose";
import { env } from "../../config/env";
import { logger } from "../../lib/logger";
import { AuditLogModel } from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { notify } from "../notifications";

/** Something about money needs a person: log it, keep an audit record and tell the admins. */
export async function alertAdmins(input: {
  /** One alert per key and admin. */
  key: string;
  message: string;
  /** What the alert is about: a booking, or failing that a person. */
  bookingId?: Types.ObjectId;
  userId?: Types.ObjectId;
  title?: string;
  session?: ClientSession;
}): Promise<void> {
  const targetType = input.bookingId ? "booking" : "user";
  const targetId = input.bookingId ?? input.userId;
  logger.error({ targetType, targetId: String(targetId), alert: input.key }, input.message);
  await AuditLogModel.create([{
    action: "payment.alert",
    targetType,
    targetId,
    meta: { key: input.key, message: input.message },
  }], { session: input.session });
  if (!env.ADMIN_USER_IDS.length) return;
  const admins = await UserModel.find({ clerkUserId: trusted({ $in: env.ADMIN_USER_IDS }) })
    .select("_id")
    .limit(20)
    .session(input.session ?? null)
    .lean()
    .exec();
  for (const admin of admins) {
    await notify({
      userId: String(admin._id),
      type: "system",
      title: input.title ?? "A payment needs your attention",
      body: `${input.message} ${input.bookingId ? "Booking" : "User"} ${String(targetId)}.`,
      dedupeKey: `alert:${input.key}`,
      session: input.session,
    });
  }
}

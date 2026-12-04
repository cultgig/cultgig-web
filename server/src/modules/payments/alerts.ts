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
  bookingId: Types.ObjectId;
  session?: ClientSession;
}): Promise<void> {
  const bookingId = String(input.bookingId);
  logger.error({ bookingId, alert: input.key }, input.message);
  await AuditLogModel.create([{
    action: "payment.alert",
    targetType: "booking",
    targetId: input.bookingId,
    meta: { key: input.key, message: input.message },
  }], { session: input.session });
  if (!env.ADMIN_USER_IDS.length) return;
  const admins = await UserModel.find({ clerkUserId: { $in: env.ADMIN_USER_IDS } })
    .select("_id")
    .limit(20)
    .session(input.session ?? null)
    .lean()
    .exec();
  for (const admin of admins) {
    await notify({
      userId: String(admin._id),
      type: "system",
      title: "A payment needs your attention",
      body: `${input.message} Booking ${bookingId}.`,
      link: `/bookings/${bookingId}`,
      dedupeKey: `alert:${input.key}`,
      session: input.session,
    });
  }
}

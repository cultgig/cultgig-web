import { Types } from "mongoose";
import { trusted } from "../../lib/db";
import type { AuthenticatedUser } from "../../middleware/auth";
import { BookingModel } from "../../models/Marketplace";
import { UserModel } from "../../models/User";

/** The only things a client's guide state says: whether to show the explainer. Nothing about the person. */
export interface FirstBookingGuideState {
  show: boolean;
}

/** Shown until the client dismisses it, and never once they have paid for a booking. */
export async function getFirstBookingGuide(user: AuthenticatedUser): Promise<FirstBookingGuideState> {
  const userId = new Types.ObjectId(user.id);
  const person = await UserModel.findById(userId).select("firstBookingGuideDismissedAt").lean().exec();
  if (!person || person.firstBookingGuideDismissedAt) return { show: false };
  const paidBefore = await BookingModel.exists({
    clientId: userId,
    paymentStatus: trusted({ $in: ["paid", "refund_pending", "refunded"] }),
  });
  return { show: !paidBefore };
}

/** Permanent, and safe to repeat: the first dismissal's time is kept. */
export async function dismissFirstBookingGuide(user: AuthenticatedUser, now = new Date()): Promise<FirstBookingGuideState> {
  await UserModel.updateOne(
    { _id: new Types.ObjectId(user.id), firstBookingGuideDismissedAt: null },
    { $set: { firstBookingGuideDismissedAt: now } },
  ).exec();
  return { show: false };
}

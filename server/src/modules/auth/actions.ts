import { Types } from "mongoose";
import { DomainError } from "../../lib/errors";
import { ArtistProfileModel, BookingModel, MediaAssetModel, PayoutModel } from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import type { AuthenticatedUser, MarketplaceRole } from "../../middleware/auth";

const activeBookingStatuses = ["awaiting_payment", "confirmed", "in_progress", "completion_pending"] as const;
const unpaidPayoutStatuses = ["held", "releasable", "released", "pending_manual", "failed"] as const;

async function loadUser(userId: string) {
  const user = await UserModel.findById(new Types.ObjectId(userId)).lean().exec();
  if (!user || user.status !== "active") throw new DomainError("not_found", "Your account could not be found.");
  return {
    id: user._id.toString(),
    clerkUserId: user.clerkUserId,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    roles: user.roles,
    status: user.status,
    isAdmin: false,
    onboarding: user.onboarding,
    consents: user.consents,
  };
}

export async function me(user: AuthenticatedUser) {
  const record = await loadUser(user.id);
  return { ...record, isAdmin: user.isAdmin };
}

export async function addRole(user: AuthenticatedUser, role: MarketplaceRole) {
  const onboardingPath = `onboarding.${role}`;
  const updated = await UserModel.findOneAndUpdate(
    { _id: new Types.ObjectId(user.id), status: "active", roles: { $ne: role } },
    {
      $addToSet: { roles: role },
      $set: { [`${onboardingPath}.step`]: 0, [`${onboardingPath}.completedAt`]: null },
    },
    { returnDocument: "after", runValidators: true },
  ).exec();

  if (updated) return me({ ...user, roles: updated.roles });
  return me(user);
}

export async function acceptTerms(
  user: AuthenticatedUser,
  versions: { termsVersion: string; privacyVersion: string },
) {
  const acceptedAt = new Date();
  const updated = await UserModel.findOneAndUpdate(
    { _id: new Types.ObjectId(user.id), status: "active" },
    {
      $set: {
        "consents.termsAt": acceptedAt,
        "consents.privacyAt": acceptedAt,
        "consents.termsVersion": versions.termsVersion,
        "consents.privacyVersion": versions.privacyVersion,
      },
    },
    { returnDocument: "after", runValidators: true },
  ).exec();
  if (!updated) throw new DomainError("not_found", "Your account could not be found.");
  return me(user);
}

export async function deleteAccount(
  user: AuthenticatedUser,
  deleteClerkUser: (clerkUserId: string) => Promise<void>,
): Promise<{ deleted: true }> {
  const userObjectId = new Types.ObjectId(user.id);
  const [activeBooking, unpaidPayout] = await Promise.all([
    BookingModel.exists({
      $or: [{ clientId: userObjectId }, { artistId: userObjectId }],
      status: { $in: activeBookingStatuses },
    }),
    PayoutModel.exists({
      artistId: userObjectId,
      status: { $in: unpaidPayoutStatuses },
    }),
  ]);
  if (activeBooking || unpaidPayout) {
    throw new DomainError("conflict", "Resolve active bookings and unpaid payouts before deleting your account.");
  }

  await ArtistProfileModel.updateMany(
    { userId: userObjectId },
    { $set: { status: "paused", publishedAt: null } },
  ).exec();
  await MediaAssetModel.updateMany(
    { ownerId: userObjectId },
    { $set: { status: "orphan" } },
  ).exec();
  await UserModel.updateOne(
    { _id: userObjectId, status: "active" },
    { $set: { status: "deleted", email: "", name: "", avatarUrl: "", roles: [] } },
  ).exec();
  await deleteClerkUser(user.clerkUserId);
  return { deleted: true };
}

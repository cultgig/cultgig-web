import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import { DomainError } from "../../lib/errors";
import {
  ArtistProfileModel,
  BookingModel,
  GigModel,
  InquiryModel,
  MediaAssetModel,
  PayoutMethodModel,
  PayoutModel,
  ReviewModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { LEGAL_VERSIONS } from "../../../../src/domain/legalVersions.js";
import type { AuthenticatedUser, MarketplaceRole } from "../../middleware/auth";
import { closeClientWork } from "../account/settings";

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
    activeRole: user.activeRole ?? null,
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
  const existing = await UserModel.findById(new Types.ObjectId(user.id)).exec();
  if (!existing || existing.status !== "active") {
    throw new DomainError("not_found", "Your account could not be found.");
  }
  const updated = await UserModel.findOneAndUpdate(
    { _id: new Types.ObjectId(user.id), status: "active", roles: trusted({ $ne: role }) },
    {
      $addToSet: { roles: role },
      $set: {
        [`${onboardingPath}.step`]: role === "artist" ? 2 : 0,
        [`${onboardingPath}.completedAt`]: null,
        ...(existing.activeRole ? {} : { activeRole: role }),
      },
    },
    { returnDocument: "after", runValidators: true },
  ).exec();

  if (updated) return me({ ...user, roles: updated.roles });
  return me(user);
}

export async function setActiveRole(user: AuthenticatedUser, role: MarketplaceRole) {
  if (!user.roles.includes(role)) {
    throw new DomainError("forbidden", "You can only activate a role already on your account.");
  }
  const updated = await UserModel.findOneAndUpdate(
    { _id: new Types.ObjectId(user.id), status: "active", roles: role },
    { $set: { activeRole: role } },
    { returnDocument: "after", runValidators: true },
  ).exec();
  if (!updated) throw new DomainError("not_found", "Your account could not be found.");
  return me({ ...user, roles: updated.roles });
}

export async function acceptTerms(
  user: AuthenticatedUser,
  versions: {
    termsVersion: string;
    privacyVersion: string;
    artistAgreementVersion: string;
    clientAgreementVersion: string;
    adultConfirmed: boolean;
  },
) {
  if (
    versions.termsVersion !== LEGAL_VERSIONS.terms
    || versions.privacyVersion !== LEGAL_VERSIONS.privacy
    || (user.roles.includes("artist") && versions.artistAgreementVersion !== LEGAL_VERSIONS.artistAgreement)
    || (user.roles.includes("client") && versions.clientAgreementVersion !== LEGAL_VERSIONS.clientAgreement)
    || versions.adultConfirmed !== true
  ) {
    throw new DomainError("invalid_input", "Review the current legal documents and confirm that you are 18 or older.");
  }
  return stampConsents(user, versions);
}

/**
 * Client onboarding only accepts the client documents; an artist agreement is never
 * stamped for a client who may enable the artist role later.
 */
export async function acceptClientTerms(
  user: AuthenticatedUser,
  versions: { termsVersion: string; privacyVersion: string; clientAgreementVersion: string; adultConfirmed: boolean },
) {
  if (
    versions.termsVersion !== LEGAL_VERSIONS.terms
    || versions.privacyVersion !== LEGAL_VERSIONS.privacy
    || versions.clientAgreementVersion !== LEGAL_VERSIONS.clientAgreement
    || versions.adultConfirmed !== true
  ) {
    throw new DomainError("invalid_input", "Review the current legal documents and confirm that you are 18 or older.");
  }
  return stampConsents(user, versions);
}

async function stampConsents(
  user: AuthenticatedUser,
  versions: {
    termsVersion: string;
    privacyVersion: string;
    artistAgreementVersion?: string;
    clientAgreementVersion?: string;
  },
) {
  const acceptedAt = new Date();
  const updated = await UserModel.findOneAndUpdate(
    { _id: new Types.ObjectId(user.id), status: "active" },
    {
      $set: {
        "consents.termsAt": acceptedAt,
        "consents.privacyAt": acceptedAt,
        "consents.adultConfirmedAt": acceptedAt,
        "consents.termsVersion": versions.termsVersion,
        "consents.privacyVersion": versions.privacyVersion,
        ...(versions.artistAgreementVersion
          ? { "consents.artistAgreementAt": acceptedAt, "consents.artistAgreementVersion": versions.artistAgreementVersion }
          : {}),
        ...(versions.clientAgreementVersion
          ? { "consents.clientAgreementAt": acceptedAt, "consents.clientAgreementVersion": versions.clientAgreementVersion }
          : {}),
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
      status: trusted({ $in: activeBookingStatuses }),
    }),
    PayoutModel.exists({
      artistId: userObjectId,
      status: trusted({ $in: unpaidPayoutStatuses }),
    }),
  ]);
  if (activeBooking || unpaidPayout) {
    throw new DomainError("conflict", "Resolve active bookings and unpaid payouts before deleting your account.");
  }

  if (user.roles.includes("client")) {
    await closeClientWork(userObjectId);
    await Promise.all([
      GigModel.updateMany(
        { clientId: userObjectId },
        {
          $set: {
            title: "Removed at client's request",
            category: "",
            secondaryCategories: [],
            description: "",
            city: "",
            eventDate: "",
            venueArea: "",
            requirements: "",
            deliverables: "",
            specialInstructions: "",
            references: "",
            equipmentAndSpaceNotes: "",
          },
          $unset: { budgetMinPaise: 1, budgetMaxPaise: 1 },
        },
      ).exec(),
      InquiryModel.deleteMany({ clientId: userObjectId }).exec(),
      ReviewModel.updateMany({ clientId: userObjectId }, { $set: { text: "" } }).exec(),
    ]);
  }

  await ArtistProfileModel.updateMany(
    { userId: userObjectId },
    { $set: { status: "paused", publishedAt: null } },
  ).exec();
  await MediaAssetModel.updateMany(
    { ownerId: userObjectId },
    { $set: { status: "orphan" } },
  ).exec();
  await PayoutMethodModel.deleteOne({ userId: userObjectId }).exec();
  await UserModel.updateOne(
    { _id: userObjectId, status: "active" },
    {
      $set: { status: "deleted", email: "", name: "", avatarUrl: "", city: "", contactPhone: "", roles: [] },
      $unset: { clientProfile: 1 },
    },
  ).exec();
  await deleteClerkUser(user.clerkUserId);
  return { deleted: true };
}

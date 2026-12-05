import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import { maskPayoutMethod, normalisePayoutMethod, type LinkedAccountStatus, type PayoutMethodInput } from "../../../../src/domain/payouts";
import type { PayoutSettings } from "../../../../src/services/backend/types";
import { env } from "../../config/env";
import { DomainError } from "../../lib/errors";
import { seal, unseal } from "../../lib/payoutCrypto";
import type { AuthenticatedUser } from "../../middleware/auth";
import { ArtistProfileModel, AuditLogModel, PayoutMethodModel, PayoutModel } from "../../models/Marketplace";
import { notify } from "../notifications";
import { alertAdmins } from "../payments/alerts";

type StoredMethod = { kind: "upi" | "bank"; masked: string; ciphertext: string; iv: string; authTag: string; updatedAt: Date };

async function linkedProfile(userId: string) {
  return ArtistProfileModel.findOne({ userId: new Types.ObjectId(userId) })
    .select("+razorpayLinkedAccountId +payoutAccountStatus")
    .lean<{ _id: Types.ObjectId; razorpayLinkedAccountId?: string; payoutAccountStatus?: LinkedAccountStatus }>()
    .exec();
}

export async function getPayoutSettings(user: AuthenticatedUser): Promise<PayoutSettings> {
  const [method, profile] = await Promise.all([
    PayoutMethodModel.findOne({ userId: new Types.ObjectId(user.id) }).select("kind masked updatedAt").lean<StoredMethod>().exec(),
    linkedProfile(user.id),
  ]);
  return {
    mode: env.PAYOUT_MODE,
    method: method ? { kind: method.kind, masked: method.masked, updatedAt: method.updatedAt.toISOString() } : null,
    setupStatus: profile?.payoutAccountStatus ?? null,
  };
}

/** Let the next job run look again at payouts that were waiting on this artist. */
async function retryNow(artistId: Types.ObjectId): Promise<void> {
  await PayoutModel.updateMany(
    { artistId, status: trusted({ $in: ["held", "releasable"] }) },
    { $set: { nextAttemptAt: null } },
  ).exec();
}

export async function savePayoutMethod(user: AuthenticatedUser, input: PayoutMethodInput): Promise<PayoutSettings> {
  const method = normalisePayoutMethod(input);
  const userId = new Types.ObjectId(user.id);
  const replaced = await PayoutMethodModel.exists({ userId });
  await PayoutMethodModel.updateOne(
    { userId },
    { $set: { kind: method.kind, masked: maskPayoutMethod(method), ...seal(JSON.stringify(method), user.id) } },
    { upsert: true, runValidators: true },
  ).exec();
  await AuditLogModel.create({ actorId: userId, action: "payout.method.saved", targetType: "user", targetId: userId, meta: { kind: method.kind } });
  await retryNow(userId);
  // Where the money goes changed: the owner should hear of it even if it wasn't them.
  if (replaced) {
    await notify({
      userId: user.id,
      type: "system",
      title: "Your payout method was changed",
      body: "If you didn't do this, contact Cultgig support at once.",
      link: "/settings?tab=payout",
    });
  }
  return getPayoutSettings(user);
}

/** For the admin payout queue only. The caller audit-logs it. */
export async function decryptPayoutMethod(artistId: Types.ObjectId): Promise<PayoutMethodInput | null> {
  const stored = await PayoutMethodModel.findOne({ userId: artistId }).lean<StoredMethod>().exec();
  return stored ? JSON.parse(unseal(stored, String(artistId))) as PayoutMethodInput : null;
}

/**
 * Route onboarding happens in the Razorpay Dashboard, so PAN and bank details never reach us.
 * This only asks an admin to add the artist there.
 */
export async function startPayoutSetup(user: AuthenticatedUser): Promise<PayoutSettings> {
  if (env.PAYOUT_MODE !== "route") {
    throw new DomainError("invalid_input", "Add a UPI ID or bank account in Settings instead.");
  }
  const profile = await linkedProfile(user.id);
  if (!profile) throw new DomainError("not_found", "Set up your artist profile first.");
  if (!profile.payoutAccountStatus || profile.payoutAccountStatus === "rejected") {
    await ArtistProfileModel.updateOne({ _id: profile._id }, { $set: { payoutAccountStatus: "created" } }).exec();
    await alertAdmins({
      key: `payout-setup:${user.id}:${Date.now()}`,
      title: "An artist asked for payout set-up",
      message: "Add them under Route > Accounts in the Razorpay Dashboard, then record the account id.",
      userId: new Types.ObjectId(user.id),
    });
  }
  return getPayoutSettings(user);
}

/** Admin: record the account created in the Dashboard, and where its verification stands. */
export async function setLinkedAccount(
  admin: AuthenticatedUser,
  input: { artistUserId: string; accountId?: string; status: LinkedAccountStatus },
): Promise<{ status: LinkedAccountStatus }> {
  const artistId = new Types.ObjectId(input.artistUserId);
  const profile = await linkedProfile(input.artistUserId);
  if (!profile) throw new DomainError("not_found", "That artist has no profile.");
  const accountId = input.accountId ?? profile.razorpayLinkedAccountId;
  if (input.status === "activated" && !accountId) {
    throw new DomainError("invalid_input", "An activated account needs its Razorpay account id.");
  }
  if (accountId && await ArtistProfileModel.exists({ razorpayLinkedAccountId: accountId, _id: trusted({ $ne: profile._id }) })) {
    throw new DomainError("duplicate", "That Razorpay account is already linked to another artist.");
  }
  await ArtistProfileModel.updateOne(
    { _id: profile._id },
    { $set: { payoutAccountStatus: input.status, ...(accountId ? { razorpayLinkedAccountId: accountId } : {}) } },
    { runValidators: true },
  ).exec();
  await AuditLogModel.create({
    actorId: new Types.ObjectId(admin.id),
    action: "payout.account.set",
    targetType: "user",
    targetId: artistId,
    meta: { status: input.status, accountId: accountId ?? "" },
  });
  if (input.status === "activated") await retryNow(artistId);
  if (input.status !== "created") {
    await notify({
      userId: input.artistUserId,
      type: "system",
      title: input.status === "activated" ? "Payout set-up is complete" : "Your payout set-up needs attention",
      body: input.status === "activated"
        ? "Earnings from completed bookings can now be sent to your bank account."
        : "Check your email from Razorpay, or contact Cultgig support.",
      link: "/artist/earnings/payouts",
      dedupeKey: `payout-account:${input.artistUserId}:${input.status}`,
    });
  }
  return { status: input.status };
}

export async function activatedAccountId(artistId: Types.ObjectId): Promise<string | null> {
  const profile = await linkedProfile(String(artistId));
  return profile?.payoutAccountStatus === "activated" ? profile.razorpayLinkedAccountId ?? null : null;
}

export async function hasPayoutMethod(artistId: Types.ObjectId): Promise<boolean> {
  return Boolean(await PayoutMethodModel.exists({ userId: artistId }));
}

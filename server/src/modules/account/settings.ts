import { Types } from "mongoose";
import { z } from "zod";
import { CLIENT_CITY_CHOICES, CLIENT_STATES } from "../../../../src/domain/clientOnboardingQuestions";
import { ONBOARDING_CATEGORIES } from "../../../../src/domain/onboardingQuestions";
import { trusted } from "../../lib/db";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  ApplicationModel,
  ArtistProfileModel,
  BookingModel,
  GigModel,
  OfferModel,
  PayoutModel,
  RefundModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { notify } from "../notifications";
import { resolveClientCity } from "../onboarding/clientOnboarding";

/* updateSettings ----------------------------------------------------- */

/**
 * Everything a person may change about their own preferences. The schema is strict, so a
 * patch that names roles, status, strikes, consents, payout data or anything else is refused
 * before it reaches the database.
 */
export const settingsPatchSchema = z.object({
  notifications: z.object({
    emailCritical: z.boolean().optional(),
    inApp: z.boolean().optional(),
    eventReminderEmail: z.boolean().optional(),
  }).strict().optional(),
  marketingEmails: z.boolean().optional(),
  /** Clients only. Feeds the same prefill as onboarding: discovery city and categories. */
  discovery: z.object({
    city: z.enum(CLIENT_CITY_CHOICES),
    cityOther: z.string().optional(),
    state: z.enum(CLIENT_STATES).optional(),
    categories: z.array(z.enum(ONBOARDING_CATEGORIES)).max(3, "Choose at most 3 categories.")
      .refine((items) => new Set(items).size === items.length, "Remove the repeated category."),
  }).strict().optional(),
}).strict();

type Rec = Record<string, unknown>;
const asRec = (value: unknown): Rec => (value && typeof value === "object" ? (value as Rec) : {});

export function settingsFrom(user: Rec) {
  const prefs = asRec(user.notificationPrefs);
  const profile = asRec(user.clientProfile);
  const quick = asRec(profile.quickAnswers);
  const city = typeof profile.city === "string" ? profile.city : "";
  return {
    userId: String(user._id ?? ""),
    notifications: {
      emailCritical: prefs.emailCritical !== false,
      inApp: prefs.inApp !== false,
      eventReminderEmail: prefs.eventReminderEmail !== false,
    },
    marketingEmails: user.marketingEmails === true,
    discovery: Array.isArray(user.roles) && user.roles.includes("client")
      ? { city, categories: Array.isArray(quick.c2) ? quick.c2.filter((c): c is string => typeof c === "string") : [] }
      : null,
  };
}

export async function updateSettings(user: AuthenticatedUser, input: unknown) {
  const parsed = settingsPatchSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input", parsed.error.issues[0]?.message ?? "Those settings can't be changed.");
  const patch = parsed.data;
  const id = new Types.ObjectId(user.id);
  const current = await UserModel.findById(id).lean<Rec>().exec();
  if (!current || current.status !== "active") throw new DomainError("not_found", "Your account could not be found.");

  const set: Rec = {};
  for (const [key, value] of Object.entries(patch.notifications ?? {})) {
    if (typeof value === "boolean") set[`notificationPrefs.${key}`] = value;
  }
  if (patch.marketingEmails !== undefined) set.marketingEmails = patch.marketingEmails;
  if (patch.discovery) {
    // Read from the stored roles, never from anything the client sent.
    if (!Array.isArray(current.roles) || !current.roles.includes("client")) {
      throw new DomainError("forbidden", "Discovery defaults are for client accounts.");
    }
    const resolved = resolveClientCity(patch.discovery);
    set["clientProfile.city"] = resolved.city;
    set["clientProfile.state"] = resolved.state;
    set["clientProfile.quickAnswers.c2"] = patch.discovery.categories;
  }
  if (!Object.keys(set).length) return settingsFrom(current);
  const updated = await UserModel.findOneAndUpdate(
    { _id: id, status: "active" },
    { $set: set },
    { returnDocument: "after", runValidators: true },
  ).lean<Rec>().exec();
  if (!updated) throw new DomainError("not_found", "Your account could not be found.");
  return settingsFrom(updated);
}

/* requestDeactivation ------------------------------------------------ */

/** Money or an event is still in flight for these. */
export const DEACTIVATION_BLOCKING_STATUSES = ["awaiting_payment", "confirmed", "in_progress", "completion_pending", "disputed"] as const;
const NEGOTIATING_STATUSES = ["inquiry", "proposal_received", "negotiating", "offer_accepted"] as const;
const UNPAID_PAYOUT_STATUSES = ["held", "releasable", "released", "pending_manual", "failed"] as const;
const LIVE_GIG_STATUSES = ["draft", "open", "paused"] as const;
const OPEN_APPLICATION_STATUSES = ["submitted", "shortlisted", "in_negotiation"] as const;
const GIG_LIMIT = 100;
const APPLICANT_NOTIFICATION_LIMIT = 500;
const LABEL: Record<string, string> = {
  awaiting_payment: "awaiting payment",
  confirmed: "confirmed",
  in_progress: "in progress",
  completion_pending: "waiting for completion",
  disputed: "in a dispute",
};
const reference = (id: unknown) => `#${String(id).slice(-6).toUpperCase()}`;

/** What stops this account from deactivating, as short sentences. Empty when nothing does. */
export async function deactivationBlockers(userId: Types.ObjectId, roles: string[]): Promise<string[]> {
  const blockers: string[] = [];
  const isClient = roles.includes("client");
  const isArtist = roles.includes("artist");
  const sides = [...(isClient ? [{ clientId: userId }] : []), ...(isArtist ? [{ artistId: userId }] : [])];
  if (!sides.length) sides.push({ clientId: userId });
  const blocking = await BookingModel.find({ $or: sides, status: trusted({ $in: DEACTIVATION_BLOCKING_STATUSES }) })
    .select("status eventDate")
    .sort({ eventStartsAt: 1 })
    .limit(6)
    .lean<{ _id: Types.ObjectId; status: string; eventDate: string }[]>()
    .exec();
  for (const booking of blocking.slice(0, 5)) {
    blockers.push(`booking ${reference(booking._id)} on ${booking.eventDate} is ${LABEL[booking.status] ?? booking.status}`);
  }
  if (blocking.length > 5) blockers.push("more bookings are still active");

  // Refunds hang off bookings, so look at the few that are pending and keep the ones that are theirs.
  const pending = await RefundModel.find({ status: "pending" }).select("bookingId").limit(500).lean<{ bookingId: Types.ObjectId }[]>().exec();
  if (pending.length) {
    const mine = await BookingModel.find({ _id: trusted({ $in: pending.map((refund) => refund.bookingId) }), $or: sides })
      .select("_id")
      .limit(5)
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    for (const booking of mine) blockers.push(`the refund for booking ${reference(booking._id)} is still being processed`);
  }
  if (isArtist && await PayoutModel.exists({ artistId: userId, status: trusted({ $in: UNPAID_PAYOUT_STATUSES }) })) {
    blockers.push("a payout to you is not finished yet");
  }
  return blockers;
}

export async function closeClientWork(userId: Types.ObjectId): Promise<void> {
  const gigs = await GigModel.find({ clientId: userId, status: trusted({ $in: LIVE_GIG_STATUSES }) })
    .select("title")
    .limit(GIG_LIMIT)
    .lean<{ _id: Types.ObjectId; title: string }[]>()
    .exec();
  if (gigs.length) {
    const gigIds = gigs.map((gig) => gig._id);
    const applications = await ApplicationModel.find({ gigId: trusted({ $in: gigIds }), status: trusted({ $in: OPEN_APPLICATION_STATUSES }) })
      .select("gigId artistId")
      .limit(APPLICANT_NOTIFICATION_LIMIT)
      .lean<{ _id: Types.ObjectId; gigId: Types.ObjectId; artistId: Types.ObjectId }[]>()
      .exec();
    await GigModel.updateMany({ _id: trusted({ $in: gigIds }), clientId: userId }, { $set: { status: "closed" } }).exec();
    await ApplicationModel.updateMany(
      { _id: trusted({ $in: applications.map((application) => application._id) }) },
      { $set: { status: "declined" } },
    ).exec();
    const profiles = await ArtistProfileModel.find({ _id: trusted({ $in: applications.map((application) => application.artistId) }) })
      .select("userId")
      .lean<{ _id: Types.ObjectId; userId: Types.ObjectId }[]>()
      .exec();
    const ownerOf = new Map(profiles.map((profile) => [String(profile._id), profile.userId]));
    const titleOf = new Map(gigs.map((gig) => [String(gig._id), gig.title]));
    for (const application of applications) {
      const owner = ownerOf.get(String(application.artistId));
      if (!owner) continue;
      await notify({
        userId: String(owner),
        type: "system",
        title: "A gig you applied to was closed",
        body: `"${titleOf.get(String(application.gigId)) ?? "A gig"}" is no longer open because the client closed their account. Your application was declined.`,
        link: "/artist/applications",
        dedupeKey: `gig-closed:${application.gigId}:${owner}`,
      });
    }
  }

  const negotiating = await BookingModel.find({ clientId: userId, status: trusted({ $in: NEGOTIATING_STATUSES }) })
    .select("_id")
    .limit(500)
    .lean<{ _id: Types.ObjectId }[]>()
    .exec();
  if (negotiating.length) {
    await OfferModel.updateMany(
      { bookingId: trusted({ $in: negotiating.map((booking) => booking._id) }), fromRole: "client", status: "pending" },
      { $set: { status: "withdrawn" } },
    ).exec();
  }
}

/**
 * Deactivation, not erasure: bookings, payments and reviews stay for accounting. The person
 * can't sign in to Cultgig again until staff restore the account. `deleteAccount` is the full path.
 */
export async function requestDeactivation(user: AuthenticatedUser): Promise<{ deactivated: true }> {
  const id = new Types.ObjectId(user.id);
  const record = await UserModel.findById(id).select("status roles").lean<{ status: string; roles: string[] }>().exec();
  if (!record || record.status !== "active") throw new DomainError("not_found", "Your account could not be found.");

  const blockers = await deactivationBlockers(id, record.roles ?? []);
  if (blockers.length) {
    throw new DomainError("conflict", `You can't deactivate yet: ${blockers.join("; ")}. Finish or resolve these first.`);
  }

  if (record.roles?.includes("client")) await closeClientWork(id);
  if (record.roles?.includes("artist")) {
    await ArtistProfileModel.updateMany({ userId: id }, { $set: { status: "paused", publishedAt: null } }).exec();
  }
  const result = await UserModel.updateOne(
    { _id: id, status: "active" },
    { $set: { status: "deactivated", deactivatedAt: new Date() } },
  ).exec();
  if (!result.matchedCount) throw new DomainError("not_found", "Your account could not be found.");
  await notify({
    userId: user.id,
    type: "system",
    title: "Your account is deactivated",
    body: "Your Cultgig account is deactivated. Your booking and payment records are kept for accounting. Contact support to come back.",
    link: "/support",
    dedupeKey: `deactivated:${user.id}`,
  });
  return { deactivated: true };
}

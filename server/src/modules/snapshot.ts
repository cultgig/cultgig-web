import { trusted } from "../lib/db";
import { savedArtistIds } from "./saved/actions";
import { SHOWN_REVIEW_STATUSES } from "../../../src/domain/reviews";
import { Types, type PipelineStage } from "mongoose";
import type { CategorySlug, ConversationThread, MarketplaceRole, PortfolioKind, ProposalStatus } from "../../../src/types/marketplace";
import type { MarketplaceSnapshot } from "../../../src/services/backend/types";
import { DomainError } from "../lib/errors";
import { notificationMilestone } from "../../../src/domain/milestones";
import { canPublish } from "../../../src/domain/canPublish";
import { istDateOnly } from "../../../src/domain/availability";
import { ApplicationModel, ArtistProfileModel, BlockedDateModel, BookingModel, ConversationModel, GigModel, InquiryModel, MessageModel, NotificationModel, OfferModel, PortfolioItemModel, ReviewModel, ServiceModel } from "../models/Marketplace";
import { UserModel } from "../models/User";
import { cachedDashboard, clearDashboardCache } from "./dashboard/cache";
import { settingsFrom } from "./account/settings";
import {
  getPublicEventSpecialtyChips,
  getPublicSpecialtyChips,
  ONBOARDING_QUESTION_OPTIONS,
} from "../../../src/domain/onboardingQuestions";

type Doc = Record<string, unknown>;

/** The system's own move to "confirmed" is the webhook's, so its time is when the money was confirmed. */
function paidAtOf(booking: Doc): string | null {
  const history = Array.isArray(booking.statusHistory) ? booking.statusHistory as Doc[] : [];
  const entry = history.find((change) => change.status === "confirmed" && change.actorRole === "system");
  return entry ? iso(entry.at) || null : null;
}
const asDoc = (value: unknown): Doc => (value && typeof value === "object" ? value as Doc : {});
const idOf = (value: unknown): string => value == null ? "" : String(value);
const stringOf = (value: unknown, fallback = ""): string => typeof value === "string" ? value : fallback;
const numberOf = (value: unknown, fallback = 0): number => typeof value === "number" && Number.isFinite(value) ? value : fallback;
const mapNumber = (value: unknown, key: string): number => value instanceof Map
  ? numberOf(value.get(key))
  : numberOf(asDoc(value)[key]);
const arrayOf = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const dateOf = (value: unknown): Date | null => {
  const date = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  return date && !Number.isNaN(date.valueOf()) ? date : null;
};
const iso = (value: unknown): string => dateOf(value)?.toISOString() ?? "";
const dateOnly = (value: unknown): string => iso(value).slice(0, 10);
const paiseToRupees = (value: unknown): number => numberOf(value) / 100;
const objectId = (value: string): Types.ObjectId | null => Types.ObjectId.isValid(value) ? new Types.ObjectId(value) : null;
const categoryOf = (value: unknown): CategorySlug => stringOf(value, "other-creative-professionals") as CategorySlug;
const proposalStatusOf = (value: unknown): ProposalStatus => {
  if (value === "declined") return "rejected";
  if (value === "accepted" || value === "superseded" || value === "expired" || value === "withdrawn") return value;
  return "pending";
};

function mapViewer(user: Doc): MarketplaceSnapshot["viewer"] {
  if (!Object.keys(user).length) return null;
  const roles = arrayOf(user.roles).filter((role): role is "artist" | "client" => role === "artist" || role === "client");
  const onboarding = asDoc(user.onboarding);
  const consents = asDoc(user.consents);
  const stateFor = (role: "artist" | "client"): "not_started" | "draft" | "complete" => {
    const state = asDoc(onboarding[role]);
    if (dateOf(state.completedAt)) return "complete";
    return numberOf(state.step) > 0 ? "draft" : "not_started";
  };
  return {
    id: stringOf(user.clerkUserId),
    email: stringOf(user.email),
    displayName: stringOf(user.name),
    phone: "",
    contactPhone: stringOf(user.contactPhone) || undefined,
    city: "",
    avatarUrl: stringOf(user.avatarUrl),
    emailVerified: false,
    roles,
    activeRole: roles.includes(user.activeRole as "artist" | "client")
      ? user.activeRole as "artist" | "client"
      : roles.includes("artist") && !roles.includes("client") ? "artist" : roles[0] ?? "client",
    onboarding: { artist: stateFor("artist"), client: stateFor("client") },
    legalConsents: {
      termsVersion: stringOf(consents.termsVersion),
      privacyVersion: stringOf(consents.privacyVersion),
      artistAgreementVersion: stringOf(consents.artistAgreementVersion),
      clientAgreementVersion: stringOf(consents.clientAgreementVersion),
      adultConfirmed: Boolean(dateOf(consents.adultConfirmedAt)),
    },
    authProvider: "clerk",
    isSample: false,
    createdAt: iso(user.createdAt),
  };
}

function mapPackage(service: Doc): MarketplaceSnapshot["artists"][number]["packages"][number] {
  const unit = stringOf(service.unit, "per_event");
  const durationMinutes = numberOf(service.durationMinutes);
  return {
    id: idOf(service._id),
    title: stringOf(service.title),
    description: stringOf(service.description),
    category: categoryOf(service.category),
    format: "on_site",
    pricingMode: "fixed_package",
    duration: durationMinutes ? `${durationMinutes} minutes` : unit.replace("per_", "per "),
    inclusions: arrayOf(service.inclusions).filter((item): item is string => typeof item === "string"),
    exclusions: [],
    priceInr: paiseToRupees(service.basePricePaise),
  };
}

function mapArtist(
  profile: Doc,
  services: Doc[],
  portfolio: Doc[],
  unavailableDates: Doc[],
  ownerUserId: string,
  isOwner: boolean,
  ownerConsents: Doc,
): MarketplaceSnapshot["artists"][number] {
  const travel = stringOf(profile.travel, "local");
  const workingMode = travel === "remote" ? "remote" : travel === "flexible" ? "both" : "on_site";
  const packages = services.map(mapPackage);
  const profileAvatar = asDoc(profile.avatar);
  const profileCover = asDoc(profile.cover);
  const quickAnswers = asDoc(profile.quickAnswers);
  const typicalPriceBand = quickAnswers.typicalPriceBand;
  const publishGate = canPublish({
    displayName: stringOf(profile.displayName),
    primaryCategory: stringOf(profile.primaryCategory),
    city: stringOf(profile.city),
    avatar: stringOf(asDoc(profile.avatar).url) ? { url: stringOf(asDoc(profile.avatar).url) } : null,
    tagline: stringOf(profile.tagline),
    bio: stringOf(profile.bio),
    activePortfolioItems: portfolio.length,
    services: services.map((service) => ({
      isActive: service.isActive === true,
      basePricePaise: typeof service.basePricePaise === "number" ? service.basePricePaise : null,
    })),
    consents: {
      termsAt: (ownerConsents.termsAt as Date | null) ?? null,
      privacyAt: (ownerConsents.privacyAt as Date | null) ?? null,
      artistAgreementAt: (ownerConsents.artistAgreementAt as Date | null) ?? null,
      adultConfirmedAt: (ownerConsents.adultConfirmedAt as Date | null) ?? null,
      termsVersion: stringOf(ownerConsents.termsVersion),
      privacyVersion: stringOf(ownerConsents.privacyVersion),
      artistAgreementVersion: stringOf(ownerConsents.artistAgreementVersion),
    },
    tattooHygieneConfirmedAt: (profile.tattooHygieneConfirmedAt as Date | null) ?? null,
  });
  const media = portfolio
    .filter((item) => item.status === "active")
    .map((item) => ({
      id: idOf(item._id),
      type: item.kind as PortfolioKind,
      title: stringOf(item.title),
      caption: stringOf(item.caption),
      mediaUrl: stringOf(item.url),
      ...(typeof item.externalVideoId === "string" && item.externalVideoId ? { videoId: item.externalVideoId } : {}),
      ...(isOwner && typeof item.publicId === "string" && item.publicId ? { publicId: item.publicId } : {}),
      ...(typeof item.posterUrl === "string" && item.posterUrl ? { posterUrl: item.posterUrl } : {}),
      ...(typeof item.durationSec === "number" ? { durationSec: item.durationSec } : {}),
      ...(isOwner && typeof item.bytes === "number" ? { bytes: item.bytes } : {}),
      featured: item.isCover === true,
      ownershipConfirmed: false,
    }));
  const prices = packages.flatMap((item) => item.priceInr === null ? [] : [item.priceInr]);
  return {
    id: idOf(profile._id),
    ...(isOwner ? { ownerUserId } : {}),
    ...(isOwner ? { publishGate } : {}),
    ...(isOwner ? { tattooHygieneConfirmedAt: iso(profile.tattooHygieneConfirmedAt) || null } : {}),
    slug: stringOf(profile.slug),
    isSample: false,
    published: profile.status === "published",
    displayName: stringOf(profile.displayName),
    tagline: stringOf(profile.tagline),
    primaryCategory: categoryOf(profile.primaryCategory),
    secondaryCategories: arrayOf(profile.secondaryCategories).map(categoryOf),
    specialties: getPublicSpecialtyChips(profile.quickAnswers, stringOf(profile.primaryCategory)),
    eventSpecialtyChips: getPublicEventSpecialtyChips(profile.quickAnswers),
    ...(isOwner && typeof typicalPriceBand === "string" && (ONBOARDING_QUESTION_OPTIONS.typicalPriceBand as readonly string[]).includes(typicalPriceBand)
      ? { typicalPriceBand }
      : {}),
    ...(isOwner && ["within_1_hour", "same_day", "next_day"].includes(String(quickAnswers.replySpeed))
      ? { replySpeed: quickAnswers.replySpeed as "within_1_hour" | "same_day" | "next_day" }
      : {}),
    ...(isOwner ? {
      responseStats: {
        medianReplyMinutes: typeof asDoc(profile.responseStats).medianReplyMinutes === "number"
          ? asDoc(profile.responseStats).medianReplyMinutes as number
          : null,
        recentReplyMinutes: arrayOf(asDoc(profile.responseStats).recentReplyMinutes)
          .filter((minutes): minutes is number => typeof minutes === "number"),
      },
    } : {}),
    city: stringOf(profile.city),
    travelCities: arrayOf(profile.serviceCities).filter((city): city is string => typeof city === "string"),
    travelRadiusKm: numberOf(profile.travelRadiusKm),
    workingMode,
    artistFormat: profile.artistFormat === "group" ? "group" : "solo",
    pricingMode: prices.length ? "starting_at" : "quote_required",
    startingPriceInr: prices.length ? Math.min(...prices) : null,
    priceMaxInr: prices.length ? Math.max(...prices) : null,
    experienceYears: numberOf(profile.experienceYears),
    languages: arrayOf(profile.languages).filter((language): language is string => typeof language === "string"),
    bio: stringOf(profile.bio),
    equipmentNotes: stringOf(profile.equipmentNotes),
    unavailableDates: unavailableDates.map((item) => dateOnly(item.date)).filter(Boolean),
    avatarUrl: stringOf(profileAvatar.url),
    avatarAlt: `${stringOf(profile.displayName)} profile`,
    coverUrl: stringOf(profileCover.url),
    coverAlt: `${stringOf(profile.displayName)} cover`,
    portfolio: media,
    packages,
    createdAt: iso(profile.createdAt),
    updatedAt: iso(profile.updatedAt),
  };
}

function mapGig(gig: Doc, client: Doc): MarketplaceSnapshot["gigs"][number] {
  const durationHours = numberOf(gig.durationHours);
  const start = stringOf(gig.startTime, "09:00");
  const [hours, minutes] = start.split(":").map(Number);
  const endMinutes = (hours * 60 + minutes + durationHours * 60) % (24 * 60);
  const endTime = `${String(Math.floor(endMinutes / 60)).padStart(2, "0")}:${String(Math.floor(endMinutes % 60)).padStart(2, "0")}`;
  const min = numberOf(gig.budgetMinPaise);
  const max = numberOf(gig.budgetMaxPaise);
  return {
    id: idOf(gig._id),
    isSample: false,
    clientId: stringOf(client.clerkUserId),
    clientDisplayName: stringOf(client.name, "Client"),
    clientType: "individual",
    title: stringOf(gig.title),
    category: categoryOf(gig.category),
    eventType: stringOf(gig.venueType),
    description: stringOf(gig.description),
    eventDate: dateOnly(gig.eventDate),
    startTime: start,
    endTime,
    city: stringOf(gig.city),
    venueArea: "",
    workingMode: gig.venueType === "remote" ? "remote" : "on_site",
    artistsNeeded: 1,
    durationSummary: `${durationHours} hours`,
    requirements: "",
    deliverables: "",
    specialInstructions: "",
    references: "",
    equipmentAndSpaceNotes: "",
    budgetMode: min === max ? "fixed" : "range",
    budgetMinInr: paiseToRupees(min),
    budgetMaxInr: paiseToRupees(max),
    travelCovered: false,
    applicationDeadline: iso(gig.expiresAt),
    experiencePreference: "",
    locationPreference: "",
    status: stringOf(gig.status, "draft") as MarketplaceSnapshot["gigs"][number]["status"],
    createdAt: iso(gig.createdAt),
    updatedAt: iso(gig.updatedAt),
  };
}

function mapApplication(application: Doc, user: Doc, conversationId: string | null): MarketplaceSnapshot["applications"][number] {
  const createdAt = dateOf(application.createdAt);
  const validUntil = createdAt ? new Date(createdAt.valueOf() + 72 * 60 * 60 * 1000).toISOString() : "";
  return {
    id: idOf(application._id),
    gigId: idOf(application.gigId),
    artistProfileId: idOf(application.artistId),
    artistUserId: stringOf(user.clerkUserId),
    message: stringOf(application.coverNote),
    quotedAmountPaise: numberOf(application.quotePaise),
    scopeSummary: "",
    portfolioItemIds: [],
    // The API only accepts an application when the date is bookable on the artist's calendar.
    availabilityConfirmed: true,
    travelCostPaise: 0,
    equipmentNotes: "",
    validUntil,
    status: stringOf(application.status, "submitted") as MarketplaceSnapshot["applications"][number]["status"],
    conversationId,
    createdAt: iso(application.createdAt),
    updatedAt: iso(application.updatedAt),
  };
}

function mapNotification(notification: Doc, user: Doc): MarketplaceSnapshot["notifications"][number] {
  const rawType = stringOf(notification.type).toLowerCase();
  const kind = rawType === "application_shortlisted"
    ? "shortlist"
    : rawType === "gig_matches_digest" || rawType === "application" || rawType === "application_received"
    ? "application"
    : rawType === "offer_received" ? "proposal"
      : rawType === "offer_countered" ? "counter_offer"
        : rawType === "offer_accepted" ? "offer_accepted"
          : rawType === "offer_rejected" ? "offer_rejected"
            : ["booking_confirmed", "completion_requested", "dispute_update", "booking"].includes(rawType) ? "booking"
              : ["payout_paid", "payout_released", "payment", "payment_receipt", "payment_confirmed"].includes(rawType) ? "payment"
                : ["event_reminder", "offer_expiring", "gig_expiring", "reminder"].includes(rawType) ? "reminder"
                  : ["review_received", "review"].includes(rawType) ? "review"
                    : rawType === "shortlist" ? "shortlist"
                      : rawType === "message" ? "message"
                        : "system";
  return {
    id: idOf(notification._id),
    userId: stringOf(user.clerkUserId),
    milestone: notificationMilestone(rawType),
    kind,
    title: stringOf(notification.title),
    detail: stringOf(notification.body),
    path: stringOf(notification.link),
    read: Boolean(notification.readAt),
    createdAt: iso(notification.createdAt),
  };
}

export interface SnapshotCursorPart {
  createdAt: string;
  id: string;
}

export interface SnapshotOptions {
  role?: "artist" | "client" | "public";
  cursor?: {
    gigs?: SnapshotCursorPart;
    applications?: SnapshotCursorPart;
    bookings?: SnapshotCursorPart;
  };
}

function beforeCursor(cursor: SnapshotCursorPart | undefined): Record<string, unknown> {
  if (!cursor || !Types.ObjectId.isValid(cursor.id)) return {};
  const createdAt = new Date(cursor.createdAt);
  if (Number.isNaN(createdAt.valueOf())) return {};
  return {
    $or: [
      { createdAt: trusted({ $lt: createdAt }) },
      { createdAt, _id: trusted({ $lt: new Types.ObjectId(cursor.id) }) },
    ],
  };
}

/** The reviews that belong in a snapshot: ones the viewer wrote, and shown ones about them. */
function viewerReviewFilter(viewerId: Types.ObjectId): Record<string, unknown> {
  return { $or: [{ clientId: viewerId }, { artistId: viewerId, status: trusted({ $in: SHOWN_REVIEW_STATUSES }) }] };
}

async function latestTimestamp(query: Promise<unknown>): Promise<number> {
  const document = asDoc(await query);
  return dateOf(document.updatedAt)?.valueOf() ?? 0;
}

/**
 * A client's version token in one command: the newest change across everything their snapshot
 * reads. Twelve separate "newest row" lookups cost twelve operations on every refresh.
 */
async function clientSnapshotVersion(viewerId: Types.ObjectId, viewerUpdatedAt: unknown): Promise<string> {
  const newest = (collection: string, match: Record<string, unknown>, field = "updatedAt"): PipelineStage => ({
    $unionWith: { coll: collection, pipeline: [{ $match: match }, { $sort: { [field]: -1, _id: -1 } }, { $limit: 1 }, { $project: { _id: 0, t: `$${field}` } }] },
  });
  const [row] = await ConversationModel.aggregate<{ latest: Date | null }>([
    { $match: { participants: viewerId } },
    { $sort: { updatedAt: -1, _id: -1 } },
    { $limit: 1 },
    { $project: { _id: 0, t: "$updatedAt" } },
    newest(GigModel.collection.name, { $or: [{ status: "open", expiresAt: { $gt: new Date() } }, { clientId: viewerId }] }),
    newest(ReviewModel.collection.name, viewerReviewFilter(viewerId)),
    newest(BookingModel.collection.name, { $or: [{ clientId: viewerId }, { artistId: viewerId }] }),
    newest(NotificationModel.collection.name, { userId: viewerId }),
    {
      // Applications to the client's own gigs, found through those gigs rather than by scanning them all.
      $unionWith: {
        coll: GigModel.collection.name,
        pipeline: [
          { $match: { clientId: viewerId } },
          { $lookup: { from: ApplicationModel.collection.name, localField: "_id", foreignField: "gigId", pipeline: [{ $sort: { updatedAt: -1, _id: -1 } }, { $limit: 1 }, { $project: { updatedAt: 1 } }], as: "latest" } },
          { $unwind: "$latest" },
          { $project: { _id: 0, t: "$latest.updatedAt" } },
        ],
      },
    },
    { $group: { _id: null, latest: { $max: "$t" } } },
  ]).exec();
  const latest = Math.max(dateOf(viewerUpdatedAt)?.valueOf() ?? 0, dateOf(row?.latest)?.valueOf() ?? 0);
  return latest > 0 ? new Date(latest).toISOString() : "";
}

async function latestSnapshotVersion(
  clerkUserId: string | null,
  role: "artist" | "client" | "public",
  known?: { _id: unknown; updatedAt?: unknown } | null,
): Promise<string> {
  const viewer = known ?? (clerkUserId
    ? await UserModel.findOne({ clerkUserId, status: "active" }).select("_id updatedAt").lean().exec()
    : null);
  if (role === "client" && viewer) {
    const id = objectId(idOf(asDoc(viewer)._id));
    if (id) return clientSnapshotVersion(id, asDoc(viewer).updatedAt);
  }
  const viewerId = viewer ? objectId(idOf(asDoc(viewer)._id)) : null;
  // Only the viewer's own profile is in the snapshot. Other artists come from searchArtists.
  const ownProfiles = viewerId && role === "artist"
    ? await ArtistProfileModel.find({ userId: viewerId }).limit(1).select("_id").lean().exec()
    : [];
  const profileIds = ownProfiles.map((profile) => objectId(idOf(profile._id))).filter((id): id is Types.ObjectId => id !== null);
  const ownProfile = ownProfiles[0] ?? null;
  const gigQuery = role === "client" && viewerId
    ? { $or: [{ status: "open", expiresAt: trusted({ $gt: new Date() }) }, { clientId: viewerId }] }
    : { status: "open", expiresAt: trusted({ $gt: new Date() }) };

  const timestamps = await Promise.all([
    viewer ? latestTimestamp(Promise.resolve(viewer)) : Promise.resolve(0),
    profileIds.length
      ? latestTimestamp(ArtistProfileModel.findOne({ _id: trusted({ $in: profileIds }) }).select("updatedAt").lean().exec())
      : Promise.resolve(0),
    latestTimestamp(GigModel.findOne(gigQuery).sort({ updatedAt: -1, _id: -1 }).select("updatedAt").lean().exec()),
    viewerId
      ? latestTimestamp(ReviewModel.findOne(viewerReviewFilter(viewerId)).sort({ updatedAt: -1, _id: -1 }).select("updatedAt").lean().exec())
      : Promise.resolve(0),
    viewerId
      ? latestTimestamp(ConversationModel.findOne({ participants: viewerId }).sort({ updatedAt: -1, _id: -1 }).select("updatedAt").lean().exec())
      : Promise.resolve(0),
    viewerId
      ? latestTimestamp(BookingModel.findOne({ $or: [{ clientId: viewerId }, { artistId: viewerId }] })
        .sort({ updatedAt: -1, _id: -1 }).select("updatedAt").lean().exec())
      : Promise.resolve(0),
    viewerId
      ? latestTimestamp(NotificationModel.findOne({ userId: viewerId }).sort({ updatedAt: -1, _id: -1 }).select("updatedAt").lean().exec())
      : Promise.resolve(0),
    role === "artist" && ownProfile
      ? latestTimestamp(ApplicationModel.findOne({ artistId: ownProfile._id }).sort({ updatedAt: -1, _id: -1 }).select("updatedAt").lean().exec())
      : Promise.resolve(0),
    role === "client" && viewerId
      ? ApplicationModel.aggregate([
        { $lookup: { from: "gigs", localField: "gigId", foreignField: "_id", as: "gig" } },
        { $unwind: "$gig" },
        { $match: { "gig.clientId": viewerId } },
        { $sort: { updatedAt: -1, _id: -1 } },
        { $limit: 1 },
        { $project: { updatedAt: 1 } },
      ]).then((rows) => dateOf(rows[0]?.updatedAt)?.valueOf() ?? 0)
      : Promise.resolve(0),
    profileIds.length
      ? latestTimestamp(ServiceModel.findOne({ artistId: trusted({ $in: profileIds }) }).sort({ updatedAt: -1, _id: -1 }).select("updatedAt").lean().exec())
      : Promise.resolve(0),
    profileIds.length
      ? latestTimestamp(PortfolioItemModel.findOne({ artistId: trusted({ $in: profileIds }) }).sort({ updatedAt: -1, _id: -1 }).select("updatedAt").lean().exec())
      : Promise.resolve(0),
    profileIds.length
      ? latestTimestamp(BlockedDateModel.findOne({ artistId: trusted({ $in: profileIds }) }).sort({ updatedAt: -1, _id: -1 }).select("updatedAt").lean().exec())
      : Promise.resolve(0),
  ]);
  const latest = Math.max(...timestamps);
  return latest > 0 ? new Date(latest).toISOString() : "";
}

export async function buildSnapshot(
  clerkUserId: string | null,
  options: SnapshotOptions = {},
): Promise<MarketplaceSnapshot> {
  const viewerDocument = clerkUserId
    ? await UserModel.findOne({ clerkUserId, status: "active" }).lean().exec()
    : null;
  const viewer = asDoc(viewerDocument);
  const viewerId = viewerDocument ? objectId(idOf(viewer._id)) : null;
  const now = new Date();
  const todayIst = istDateOnly(now);

  const [ownedProfiles, publicGigs, ownedGigs, conversations, bookings, notifications, reviews, unreadNotificationCount] = await Promise.all([
    viewerId && options.role !== "client" && options.role !== "public"
      ? ArtistProfileModel.find({ userId: viewerId }).limit(1).lean().exec()
      : Promise.resolve([]),
    options.role === "client" ? Promise.resolve([]) : GigModel.find({
      status: "open",
      expiresAt: trusted({ $gt: now }),
      ...beforeCursor(options.cursor?.gigs),
    }).sort({ createdAt: -1, _id: -1 }).limit(50).lean().exec(),
    viewerId && options.role !== "artist" && options.role !== "public"
      ? GigModel.find({ clientId: viewerId, ...beforeCursor(options.cursor?.gigs) })
        .sort({ createdAt: -1, _id: -1 }).limit(50).lean().exec()
      : Promise.resolve([]),
    viewerId && options.role !== "public"
      ? ConversationModel.find({ participants: viewerId }).sort({ lastMessageAt: -1 }).limit(100).lean().exec()
      : Promise.resolve([]),
    viewerId && options.role !== "public" ? BookingModel.find({
      $and: [
        { $or: [{ clientId: viewerId }, { artistId: viewerId }] },
        beforeCursor(options.cursor?.bookings),
      ],
    }).sort({ createdAt: -1, _id: -1 }).limit(50).lean().exec() : Promise.resolve([]),
    viewerId && options.role !== "public"
      ? NotificationModel.find({ userId: viewerId }).sort({ createdAt: -1 }).limit(100).lean().exec()
      : Promise.resolve([]),
    viewerId && options.role !== "public"
      ? ReviewModel.find(viewerReviewFilter(viewerId)).sort({ createdAt: -1 }).limit(100).lean().exec()
      : Promise.resolve([]),
    viewerId && options.role !== "public"
      ? NotificationModel.countDocuments({ userId: viewerId, readAt: null }).exec()
      : Promise.resolve(0),
  ]);
  // The viewer's own profile only. Everyone else's comes from searchArtists / getPublicArtistProfile.
  const profileDocs = ownedProfiles
    .map(asDoc)
    .filter((profile, index, list) => list.findIndex((candidate) => idOf(candidate._id) === idOf(profile._id)) === index);
  const gigDocs = [...publicGigs, ...ownedGigs]
    .map(asDoc)
    .filter((gig, index, list) => list.findIndex((candidate) => idOf(candidate._id) === idOf(gig._id)) === index)
    .sort((left, right) => (dateOf(right.createdAt)?.valueOf() ?? 0) - (dateOf(left.createdAt)?.valueOf() ?? 0)
      || idOf(right._id).localeCompare(idOf(left._id)))
    .slice(0, 50);
  const conversationDocs = conversations.map(asDoc);
  const bookingDocs = bookings.map(asDoc);
  const ownedGigIdSet = new Set(ownedGigs.map((gig) => idOf(asDoc(gig)._id)));
  const ownProfileIds = profileDocs.filter((profile) => idOf(profile.userId) === idOf(viewer._id)).map((profile) => idOf(profile._id));
  const ownProfileObjectIds = ownProfileIds.map(objectId).filter((id): id is Types.ObjectId => id !== null);
  const ownGigObjectIds = [...ownedGigIdSet].map(objectId).filter((id): id is Types.ObjectId => id !== null);

  const applicationConditions: Doc[] = [];
  if (ownProfileObjectIds.length) applicationConditions.push({ artistId: trusted({ $in: ownProfileObjectIds }) });
  if (ownGigObjectIds.length) applicationConditions.push({ gigId: trusted({ $in: ownGigObjectIds }) });
  const applications = viewerId && applicationConditions.length
    ? await ApplicationModel.find({
      $and: [
        { $or: applicationConditions },
        beforeCursor(options.cursor?.applications),
      ],
    }).sort({ createdAt: -1, _id: -1 }).limit(50).lean().exec()
    : [];
  const applicationDocs = applications.map(asDoc);

  const contexts = conversationDocs.map((conversation) => asDoc(conversation.context));
  const gigContextIds = contexts.filter((context) => context.type === "gig").map((context) => objectId(idOf(context.refId))).filter((id): id is Types.ObjectId => id !== null);
  const inquiryContextIds = contexts.filter((context) => context.type === "inquiry").map((context) => objectId(idOf(context.refId))).filter((id): id is Types.ObjectId => id !== null);
  const bookingContextIds = contexts.filter((context) => context.type === "booking").map((context) => objectId(idOf(context.refId))).filter((id): id is Types.ObjectId => id !== null);

  const [contextGigs, contextInquiries, contextBookings] = await Promise.all([
    gigContextIds.length ? GigModel.find({ _id: trusted({ $in: gigContextIds }) }).lean().exec() : Promise.resolve([]),
    inquiryContextIds.length ? InquiryModel.find({ _id: trusted({ $in: inquiryContextIds }) }).lean().exec() : Promise.resolve([]),
    bookingContextIds.length ? BookingModel.find({ _id: trusted({ $in: bookingContextIds }) }).lean().exec() : Promise.resolve([]),
  ]);
  const contextGigDocs = contextGigs.map(asDoc);
  const contextInquiryDocs = contextInquiries.map(asDoc);
  const contextBookingDocs = contextBookings.map(asDoc);
  const linkedInquiryIds = contextBookingDocs
    .map((booking) => objectId(idOf(booking.inquiryId)))
    .filter((id): id is Types.ObjectId => id !== null);
  if (linkedInquiryIds.length) {
    const linkedInquiries = await InquiryModel.find({ _id: trusted({ $in: linkedInquiryIds }) }).lean().exec();
    contextInquiryDocs.push(...linkedInquiries.map(asDoc));
  }
  // Booking threads take their subject, city and category from the booking's gig.
  const bookingGigIds = [...bookingDocs, ...contextBookingDocs]
    .map((booking) => objectId(idOf(booking.gigId))).filter((id): id is Types.ObjectId => id !== null);
  if (bookingGigIds.length) {
    contextGigDocs.push(...(await GigModel.find({ _id: trusted({ $in: bookingGigIds }) }).lean().exec()).map(asDoc));
  }
  const conversationIdByContext = new Map(conversationDocs.map((conversation) => [idOf(asDoc(conversation.context).refId), idOf(conversation._id)]));
  const conversationIdByApplication = new Map(contextBookingDocs
    .filter((booking) => booking.applicationId)
    .map((booking) => [idOf(booking.applicationId), conversationIdByContext.get(idOf(booking._id)) ?? null]));
  const conversationParticipantIds = conversationDocs.flatMap((conversation) => arrayOf(conversation.participants).map(idOf));
  const applicationProfileIds = applicationDocs.map((application) => idOf(application.artistId));
  const contextualArtistUserIds = [
    ...conversationParticipantIds,
    ...contextBookingDocs.map((booking) => idOf(booking.artistId)),
    ...reviews.map((review) => idOf(asDoc(review).artistId)),
  ].map(objectId).filter((id): id is Types.ObjectId => id !== null);
  const contextualArtistProfileIds = contextInquiryDocs.map((inquiry) => objectId(idOf(inquiry.artistId))).filter((id): id is Types.ObjectId => id !== null);
  const appProfileObjectIds = applicationProfileIds.map(objectId).filter((id): id is Types.ObjectId => id !== null);
  // An empty $or matches every document, so with nothing to look up there must be no query at all.
  const relatedProfileConditions = [
    ...(contextualArtistUserIds.length ? [{ userId: trusted({ $in: contextualArtistUserIds }) }] : []),
    ...(contextualArtistProfileIds.length ? [{ _id: trusted({ $in: contextualArtistProfileIds }) }] : []),
    ...(appProfileObjectIds.length ? [{ _id: trusted({ $in: appProfileObjectIds }) }] : []),
  ];
  const relatedProfiles = viewerId && relatedProfileConditions.length
    ? await ArtistProfileModel.find({ $or: relatedProfileConditions }).limit(500).lean().exec()
    : [];
  const allProfileDocs = [...profileDocs, ...relatedProfiles.map(asDoc)]
    .filter((profile, index, list) => list.findIndex((candidate) => idOf(candidate._id) === idOf(profile._id)) === index);
  const userIds = new Set<string>();
  const addUserId = (value: unknown) => { const id = idOf(value); if (id) userIds.add(id); };
  allProfileDocs.forEach((profile) => addUserId(profile.userId));
  gigDocs.forEach((gig) => addUserId(asDoc(gig).clientId));
  conversationDocs.forEach((conversation) => arrayOf(conversation.participants).forEach(addUserId));
  [...bookingDocs, ...contextBookingDocs].forEach((booking) => {
    addUserId(asDoc(booking).clientId);
    addUserId(asDoc(booking).artistId);
  });
  contextInquiryDocs.forEach((inquiry) => addUserId(inquiry.clientId));
  reviews.forEach((review) => {
    addUserId(asDoc(review).clientId);
    addUserId(asDoc(review).artistId);
  });
  notifications.forEach((notification) => addUserId(asDoc(notification).userId));
  const userObjectIds = [...userIds].map(objectId).filter((id): id is Types.ObjectId => id !== null);
  const userDocs = userObjectIds.length ? (await UserModel.find({ _id: trusted({ $in: userObjectIds }) }).limit(3_000).lean().exec()).map(asDoc) : [];
  const usersById = new Map(userDocs.map((user) => [idOf(user._id), user]));
  if (viewerDocument) usersById.set(idOf(viewer._id), viewer);
  const profilesById = new Map(allProfileDocs.map((profile) => [idOf(profile._id), profile]));
  const profilesByUserId = new Map(allProfileDocs.map((profile) => [idOf(profile.userId), profile]));
  const profileIdsForListings = profileDocs.map((profile) => objectId(idOf(profile._id))).filter((id): id is Types.ObjectId => id !== null);
  const [services, portfolio, blockedDates] = await Promise.all([
    profileIdsForListings.length ? ServiceModel.find({ artistId: trusted({ $in: profileIdsForListings }), isActive: true }).sort({ artistId: 1, createdAt: 1 }).limit(100).lean().exec() : Promise.resolve([]),
    profileIdsForListings.length ? PortfolioItemModel.find({ artistId: trusted({ $in: profileIdsForListings }), status: "active" }).sort({ artistId: 1, order: 1 }).limit(500).lean().exec() : Promise.resolve([]),
    profileIdsForListings.length ? BlockedDateModel.find({ artistId: trusted({ $in: profileIdsForListings }), date: trusted({ $gte: todayIst }) }).sort({ artistId: 1, date: 1 }).limit(1_000).lean().exec() : Promise.resolve([]),
  ]);
  const servicesByArtist = new Map<string, Doc[]>();
  const portfolioByArtist = new Map<string, Doc[]>();
  const datesByArtist = new Map<string, Doc[]>();
  const groupByArtist = (rows: unknown[], target: Map<string, Doc[]>) => {
    for (const row of rows) {
      const doc = asDoc(row);
      const artistId = idOf(doc.artistId);
      const group = target.get(artistId) ?? [];
      group.push(doc);
      target.set(artistId, group);
    }
  };
  groupByArtist(services, servicesByArtist);
  groupByArtist(portfolio, portfolioByArtist);
  groupByArtist(blockedDates, datesByArtist);
  const artists = allProfileDocs
    .filter((profile) => idOf(profile.userId) === idOf(viewer._id)
      || (profile.status === "published" && usersById.get(idOf(profile.userId))?.status === "active"))
    .map((profile) => mapArtist(
      profile,
      servicesByArtist.get(idOf(profile._id)) ?? [],
      portfolioByArtist.get(idOf(profile._id)) ?? [],
      datesByArtist.get(idOf(profile._id)) ?? [],
      stringOf(usersById.get(idOf(profile.userId))?.clerkUserId),
      idOf(profile.userId) === idOf(viewer._id),
      asDoc(usersById.get(idOf(profile.userId))?.consents),
    ));
  const snapshotGigs = gigDocs
    .filter((gig) => idOf(gig.clientId) === idOf(viewer._id)
      || (gig.status === "open"
        && (dateOf(gig.expiresAt)?.valueOf() ?? 0) > now.valueOf()
        && usersById.get(idOf(gig.clientId))?.status === "active"))
    .map((gig) => mapGig(gig, usersById.get(idOf(gig.clientId)) ?? {}));
  const snapshotApplications = applicationDocs
    .filter((application) => {
      const artistId = idOf(application.artistId);
      const gigId = idOf(application.gigId);
      return ownProfileIds.includes(artistId) || ownedGigIdSet.has(gigId);
    })
    .map((application) => {
      const profile = profilesById.get(idOf(application.artistId)) ?? {};
      return mapApplication(application, usersById.get(idOf(profile.userId)) ?? {}, conversationIdByApplication.get(idOf(application._id)) ?? null);
    });

  const messagesByConversation = new Map<string, Doc[]>();
  const offersByBooking = new Map<string, Doc[]>();
  const conversationObjectIds = conversationDocs
    .map((conversation) => objectId(idOf(conversation._id)))
    .filter((id): id is Types.ObjectId => id !== null);
  const groupedMessages: Array<{ _id: Types.ObjectId; message: unknown }> = conversationObjectIds.length
    ? await MessageModel.aggregate([
      { $match: { conversationId: { $in: conversationObjectIds } } },
      { $sort: { conversationId: 1, createdAt: -1, _id: -1 } },
      { $group: { _id: "$conversationId", message: { $first: "$$ROOT" } } },
    ]).exec()
    : [];
  for (const group of groupedMessages) {
    messagesByConversation.set(idOf(group._id), [asDoc(group.message)]);
  }
  const offerBookingIds = [...new Set(bookingContextIds.map(String))].map(objectId).filter((id): id is Types.ObjectId => id !== null);
  const offers = offerBookingIds.length ? await OfferModel.find({ bookingId: trusted({ $in: offerBookingIds }) }).sort({ bookingId: 1, version: 1 }).limit(10_000).lean().exec() : [];
  for (const row of offers) {
    const offer = asDoc(row);
    const key = idOf(offer.bookingId);
    const group = offersByBooking.get(key) ?? [];
    group.push(offer);
    offersByBooking.set(key, group);
  }
  const gigById = new Map(contextGigDocs.map((gig) => [idOf(gig._id), gig]));
  const inquiryById = new Map(contextInquiryDocs.map((inquiry) => [idOf(inquiry._id), inquiry]));
  const bookingById = new Map(contextBookingDocs.map((booking) => [idOf(booking._id), booking]));
  const snapshotConversations: MarketplaceSnapshot["conversations"] = conversationDocs.map((conversation) => {
    const conversationId = idOf(conversation._id);
    const context = asDoc(conversation.context);
    const contextId = idOf(context.refId);
    const gig = gigById.get(context.type === "booking" ? idOf(bookingById.get(contextId)?.gigId) : contextId) ?? {};
    const inquiry = inquiryById.get(contextId) ?? {};
    const booking = bookingById.get(contextId) ?? {};
    const linkedInquiry = context.type === "booking" ? inquiryById.get(idOf(booking.inquiryId)) : undefined;
    const participantIds = arrayOf(conversation.participants).map(idOf);
    const contextClientId = context.type === "gig" ? idOf(gig.clientId)
      : context.type === "inquiry" ? idOf(inquiry.clientId)
        : idOf(booking.clientId);
    const clientMongoId = contextClientId || participantIds.find((candidate) => candidate !== idOf(viewer._id)) || "";
    const artistMongoId = context.type === "inquiry" ? idOf(asDoc(profilesById.get(idOf(inquiry.artistId))).userId)
      : context.type === "booking" ? idOf(booking.artistId)
        : participantIds.find((candidate) => candidate !== clientMongoId) ?? "";
    const artistProfile = context.type === "inquiry" ? profilesById.get(idOf(inquiry.artistId))
      : profilesByUserId.get(artistMongoId);
    const clientUser = usersById.get(clientMongoId) ?? {};
    const artistUser = usersById.get(artistMongoId) ?? {};
    const bookingRef = context.type === "booking" ? contextId : "";
    const relevantBookingOffers = offersByBooking.get(bookingRef) ?? [];
    const messages = (messagesByConversation.get(conversationId) ?? []).map((message) => {
      const senderId = idOf(message.senderId);
      const sender = usersById.get(senderId) ?? {};
      const senderRole: MarketplaceRole | "system" = message.system === true ? "system" : senderId === artistMongoId ? "artist" : senderId === clientMongoId ? "client" : "system";
      return {
        id: idOf(message._id),
        conversationId,
        senderUserId: stringOf(sender.clerkUserId) || null,
        senderRole,
        senderName: stringOf(sender.name, senderRole === "system" ? "Cultgig" : "User"),
        body: stringOf(message.body),
        proposalId: null,
        createdAt: iso(message.createdAt),
      };
    });
    const proposals = relevantBookingOffers.map((offer) => ({
      id: idOf(offer._id),
      conversationId,
      version: numberOf(offer.version),
      proposedByUserId: stringOf((offer.fromRole === "artist" ? artistUser : clientUser).clerkUserId),
      proposedByRole: stringOf(offer.fromRole, "client") as "artist" | "client",
      proposedByName: stringOf((offer.fromRole === "artist" ? artistUser : clientUser).name),
      amountPaise: numberOf(offer.amountPaise),
      currency: "INR" as const,
      eventDate: dateOnly(booking.eventDate),
      duration: "",
      deliverables: stringOf(offer.message),
      inclusions: [],
      exclusions: [],
      travelNotes: "",
      cancellationTerms: "",
      validUntil: iso(offer.expiresAt),
      status: proposalStatusOf(offer.status),
      respondsToProposalId: null,
      createdAt: iso(offer.createdAt),
      respondedAt: offer.status === "pending" ? null : iso(offer.updatedAt),
    }));
    const eventGig = context.type === "inquiry" ? {} : gig;
    const eventInquiry = context.type === "inquiry" ? inquiry : linkedInquiry ?? {};
    const eventBooking = context.type === "booking" ? booking : {};
    const conversationArtistProfile = artistProfile ?? {};
    return {
      id: conversationId,
      isSample: false,
      subject: stringOf(eventGig.title, stringOf(eventInquiry.eventTitle, stringOf(eventInquiry.message, "Booking conversation"))),
      clientUserId: stringOf(clientUser.clerkUserId),
      clientName: stringOf(clientUser.name),
      artistUserId: stringOf(artistUser.clerkUserId),
      artistProfileId: idOf(conversationArtistProfile._id),
      artistName: stringOf(conversationArtistProfile.displayName, stringOf(artistUser.name)),
      artistSlug: stringOf(conversationArtistProfile.slug),
      category: categoryOf(eventGig.category ?? conversationArtistProfile.primaryCategory),
      city: stringOf(eventGig.city ?? eventInquiry.city ?? eventBooking.city),
      gigId: context.type === "gig" ? contextId : idOf(booking.gigId) || null,
      applicationId: idOf(booking.applicationId) || null,
      inquiry: Object.keys(eventInquiry).length ? {
        eventTitle: stringOf(eventInquiry.eventTitle, stringOf(eventInquiry.message)),
        eventType: stringOf(eventInquiry.eventType),
        eventDate: dateOnly(eventInquiry.eventDate),
        eventTime: stringOf(eventInquiry.eventTime),
        city: stringOf(eventInquiry.city),
        venue: stringOf(eventInquiry.venue),
        duration: stringOf(eventInquiry.duration),
        requirements: stringOf(eventInquiry.requirements),
        estimatedBudgetInr: eventInquiry.budgetPaise == null ? null : paiseToRupees(eventInquiry.budgetPaise),
      } : null,
      ...(Object.keys(eventInquiry).length
        ? { inquiryStatus: String(eventInquiry.status ?? "open") as ConversationThread["inquiryStatus"] }
        : {}),
      contactsUnlocked: conversation.contactsUnlocked === true,
      unreadCountByUser: {
        [stringOf(clientUser.clerkUserId)]: mapNumber(conversation.unread, clientMongoId),
        [stringOf(artistUser.clerkUserId)]: mapNumber(conversation.unread, artistMongoId),
      },
      ...(conversation.contactsUnlocked === true && (clientMongoId === idOf(viewer._id) ? artistUser.contactPhone : clientUser.contactPhone)
        ? { otherContactPhone: stringOf(clientMongoId === idOf(viewer._id) ? artistUser.contactPhone : clientUser.contactPhone) }
        : {}),
      bookingId: bookingRef || null,
      messages,
      proposals,
      lastReadAt: {},
      createdAt: iso(conversation.createdAt),
      updatedAt: iso(conversation.updatedAt),
    };
  });

  const conversationIdByBooking = new Map(snapshotConversations.flatMap((conversation) => conversation.bookingId ? [[conversation.bookingId, conversation.id] as const] : []));
  const snapshotsByBooking = new Map<string, Doc[]>();
  for (const offer of offers.map(asDoc)) {
    const key = idOf(offer.bookingId);
    const group = snapshotsByBooking.get(key) ?? [];
    group.push(offer);
    snapshotsByBooking.set(key, group);
  }
  const snapshotBookings: MarketplaceSnapshot["bookings"] = bookingDocs.map((booking) => {
    const bookingId = idOf(booking._id);
    const clientUser = usersById.get(idOf(booking.clientId)) ?? {};
    const artistUser = usersById.get(idOf(booking.artistId)) ?? {};
    const artistProfile = profilesByUserId.get(idOf(booking.artistId)) ?? {};
    const relatedGig = gigById.get(idOf(booking.gigId)) ?? {};
    const relatedOffers = snapshotsByBooking.get(bookingId) ?? [];
    const acceptedOffer = relatedOffers.find((offer) => offer.status === "accepted");
    const feeSnapshot = asDoc(booking.feeSnapshot);
    return {
      id: bookingId,
      isSample: false,
      conversationId: conversationIdByBooking.get(bookingId) ?? "",
      gigId: idOf(booking.gigId) || null,
      title: stringOf(relatedGig.title, "Marketplace booking"),
      clientUserId: stringOf(clientUser.clerkUserId),
      clientName: stringOf(clientUser.name),
      artistUserId: stringOf(artistUser.clerkUserId),
      artistProfileId: idOf(artistProfile._id),
      artistName: stringOf(artistProfile.displayName, stringOf(artistUser.name)),
      artistSlug: stringOf(artistProfile.slug),
      acceptedProposalId: idOf(acceptedOffer?._id),
      acceptedProposalVersion: numberOf(acceptedOffer?.version),
      grossAmountPaise: numberOf(feeSnapshot.clientTotalPaise),
      platformFeePaise: numberOf(feeSnapshot.clientFeePaise),
      artistSharePaise: numberOf(feeSnapshot.artistPayoutPaise),
      currency: "INR",
      eventDate: dateOnly(booking.eventDate),
      city: stringOf(booking.city),
      duration: stringOf(relatedGig.durationHours) ? `${String(relatedGig.durationHours)} hours` : "",
      deliverables: "",
      inclusions: [],
      exclusions: [],
      cancellationTerms: "",
      status: stringOf(booking.status, "inquiry") as MarketplaceSnapshot["bookings"][number]["status"],
      paymentStatus: stringOf(booking.paymentStatus, "provider_unavailable") as MarketplaceSnapshot["bookings"][number]["paymentStatus"],
      // Only a verified payment moves a booking to confirmed on the system's say-so.
      paidAt: paidAtOf(booking),
      cancellationReason: stringOf(booking.cancelReason) || null,
      timeline: [],
      createdAt: iso(booking.createdAt),
      updatedAt: iso(booking.updatedAt),
    };
  });
  const profileByArtistUserId = new Map(allProfileDocs.map((profile) => [idOf(profile.userId), profile]));
  const snapshotReviews: MarketplaceSnapshot["reviews"] = reviews.filter((row) => {
    const review = asDoc(row);
    return idOf(review.clientId) === idOf(viewer._id)
      || (review.status !== "hidden" && usersById.get(idOf(review.artistId))?.status === "active");
  }).map((row) => {
    const review = asDoc(row);
    const rating = numberOf(review.rating);
    const reviewer = usersById.get(idOf(review.clientId)) ?? {};
    const artistProfile = profileByArtistUserId.get(idOf(review.artistId)) ?? {};
    // That an artist has reported a review is between them and staff.
    const status = review.status === "hidden" ? "removed" : "published";
    // Everyone else sees a verified client, not who it was or which booking.
    const mine = idOf(review.clientId) === idOf(viewer._id);
    const participant = mine || idOf(review.artistId) === idOf(viewer._id);
    return {
      id: idOf(review._id),
      bookingId: participant ? idOf(review.bookingId) : "",
      reviewerUserId: mine ? stringOf(reviewer.clerkUserId) : "",
      reviewerName: participant ? stringOf(reviewer.name) : "Verified client",
      artistProfileId: idOf(artistProfile._id),
      ratings: { overall: rating, professionalism: rating, communication: rating, quality: rating, punctuality: rating },
      text: stringOf(review.text),
      reply: stringOf(review.artistReply),
      repliedAt: review.artistRepliedAt ? iso(review.artistRepliedAt) : undefined,
      status,
      isSample: false,
      createdAt: iso(review.createdAt),
    };
  });

  const viewerProfile = profileDocs.find((profile) => idOf(profile.userId) === idOf(viewer._id));
  const snapshot: MarketplaceSnapshot = {
    viewer: mapViewer(viewer),
    settings: viewerDocument ? settingsFrom(viewer) : null,
    notificationPrefs: viewerDocument
      ? { eventReminderEmail: asDoc(viewer.notificationPrefs).eventReminderEmail !== false }
      : null,
    unreadNotificationCount,
    artists,
    myArtistProfile: viewerProfile
      ? artists.find((artist) => artist.id === idOf(viewerProfile._id)) ?? null
      : null,
    myClientProfile: null,
    gigs: snapshotGigs,
    applications: snapshotApplications,
    conversations: snapshotConversations,
    bookings: snapshotBookings,
    notifications: notifications.map((notification) => mapNotification(asDoc(notification), viewer)),
    savedArtistIds: [],
    reviews: snapshotReviews,
    supportTickets: [],
  };
  if (!clerkUserId || !options.role) return snapshot;

  const viewerIdString = snapshot.viewer?.id;
  if (!viewerIdString) return snapshot;
  if (options.role === "artist") {
    snapshot.myClientProfile = null;
    snapshot.gigs = snapshot.gigs.filter((gig) => gig.status === "open" && gig.clientId !== viewerIdString);
    snapshot.applications = snapshot.applications.filter((application) => application.artistUserId === viewerIdString);
    snapshot.conversations = snapshot.conversations.filter((conversation) => conversation.artistUserId === viewerIdString);
    snapshot.bookings = snapshot.bookings.filter((booking) => booking.artistUserId === viewerIdString);
    snapshot.savedArtistIds = [];
    snapshot.reviews = snapshot.reviews.filter((review) => review.artistProfileId === snapshot.myArtistProfile?.id || review.status === "published");
  } else if (options.role === "client") {
    const ownedGigIds = new Set(snapshot.gigs.filter((gig) => gig.clientId === viewerIdString).map((gig) => gig.id));
    snapshot.myArtistProfile = null;
    snapshot.artists = snapshot.artists.filter((artist) => artist.published);
    snapshot.gigs = snapshot.gigs.filter((gig) => gig.clientId === viewerIdString);
    snapshot.applications = snapshot.applications.filter((application) => ownedGigIds.has(application.gigId));
    snapshot.conversations = snapshot.conversations.filter((conversation) => conversation.clientUserId === viewerIdString);
    snapshot.bookings = snapshot.bookings.filter((booking) => booking.clientUserId === viewerIdString);
    snapshot.savedArtistIds = await savedArtistIds(idOf(viewer._id));
  } else if (options.role === "public") {
    snapshot.myArtistProfile = null;
    snapshot.myClientProfile = null;
    snapshot.artists = snapshot.artists.filter((artist) => artist.published);
    snapshot.gigs = snapshot.gigs.filter((gig) => gig.status === "open" && gig.clientId !== viewerIdString);
    snapshot.applications = [];
    snapshot.conversations = [];
    snapshot.bookings = [];
    snapshot.notifications = [];
    snapshot.unreadNotificationCount = 0;
    snapshot.savedArtistIds = [];
    snapshot.reviews = snapshot.reviews.filter((review) => review.status === "published");
    snapshot.supportTickets = [];
  }
  return snapshot;
}

/**
 * A signed-in snapshot is kept for a few seconds per person and per question ("everything" or
 * "anything newer than this version?"). The same person's own writes, and anything that notifies
 * them, empty it (see dashboard/cache.ts), so changes still show up straight away.
 */
const SNAPSHOT_CACHE_MS = 15_000;

export function resetSnapshotCacheForTests(): void {
  clearDashboardCache();
}

export async function getSnapshot(
  clerkUserId: string | null,
  options: SnapshotOptions & { sinceVersion?: string } = {},
): Promise<Record<string, unknown>> {
  let selectedRole = options.role;
  if (!clerkUserId && selectedRole && selectedRole !== "public") {
    throw new DomainError("forbidden", "Sign in and enable this role to request its snapshot.");
  }
  let known: { _id: unknown; updatedAt?: unknown } | null = null;
  if (clerkUserId) {
    const user = await UserModel.findOne({ clerkUserId, status: "active" })
      .select("roles activeRole updatedAt").lean().exec();
    known = user;
    const roles = arrayOf(user?.roles).filter((role): role is "artist" | "client" => role === "artist" || role === "client");
    if (selectedRole && selectedRole !== "public" && !roles.includes(selectedRole)) {
      throw new DomainError("forbidden", "You can only request a snapshot for a role on your account.");
    }
    selectedRole ??= user?.activeRole === "artist" || user?.activeRole === "client"
      ? user.activeRole
      : roles[0];
  }
  selectedRole ??= "public";
  const role = selectedRole;

  const load = async (): Promise<Record<string, unknown>> => {
    const snapshotVersion = await latestSnapshotVersion(clerkUserId, role, known);
    if (!options.cursor && options.sinceVersion
      && Date.parse(options.sinceVersion) === Date.parse(snapshotVersion)) {
      return { unchanged: true, snapshotVersion };
    }
    return withCursors(await buildSnapshot(clerkUserId, { ...options, role }), snapshotVersion);
  };
  const userId = known ? idOf(asDoc(known)._id) : null;
  if (!userId || options.cursor) return load();
  return cachedDashboard(userId, load, Date.now(), `snapshot:${role}:${options.sinceVersion ?? "full"}`, SNAPSHOT_CACHE_MS);
}

function withCursors(snapshot: MarketplaceSnapshot, snapshotVersion: string): Record<string, unknown> {
  const nextCursor = {
    gigs: snapshot.gigs.length === 50 ? {
      createdAt: snapshot.gigs[49]?.createdAt ?? "",
      id: snapshot.gigs[49]?.id ?? "",
    } : null,
    applications: snapshot.applications.length === 50 ? {
      createdAt: snapshot.applications[49]?.createdAt ?? "",
      id: snapshot.applications[49]?.id ?? "",
    } : null,
    bookings: snapshot.bookings.length === 50 ? {
      createdAt: snapshot.bookings[49]?.createdAt ?? "",
      id: snapshot.bookings[49]?.id ?? "",
    } : null,
  };
  return { ...snapshot, snapshotVersion, nextCursor };
}

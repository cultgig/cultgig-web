import type { MarketplaceSnapshot } from "../../../src/services/backend/types.js";
import type { UserAccount } from "../../../src/types/marketplace.js";
import { DomainError } from "../lib/errors";
import {
  ApplicationModel,
  ArtistProfileModel,
  AvailabilityBlockModel,
  BookingModel,
  ClientProfileModel,
  ConversationModel,
  GigModel,
  MessageModel,
  NotificationModel,
  PortfolioItemModel,
  ProposalModel,
  ReviewModel,
  SavedArtistModel,
  ServicePackageModel,
  SupportTicketModel,
  UserSettingsModel,
} from "../models/Marketplace";
import { UserModel } from "../models/User";

const ARTIST_LIMIT = 200;
const GIG_LIMIT = 200;
const APPLICATION_LIMIT = 500;
const CONVERSATION_LIMIT = 100;
const BOOKING_LIMIT = 200;
const NOTIFICATION_LIMIT = 100;
const REVIEW_LIMIT = 200;
const SUPPORT_TICKET_LIMIT = 100;
const RELATED_ROW_LIMIT = 5_000;
const THREAD_MESSAGE_LIMIT = 200;
const THREAD_PROPOSAL_LIMIT = 200;

type PlainDocument = Record<string, unknown> & { _id?: unknown; id?: unknown };

function toPlain(document: unknown): PlainDocument {
  if (typeof document === "object" && document !== null && "toObject" in document &&
      typeof document.toObject === "function") {
    return document.toObject({ depopulate: true, getters: false, virtuals: false }) as PlainDocument;
  }
  return document as PlainDocument;
}

function toApiRecord<T>(document: unknown): T {
  const plain = toPlain(document);
  const { _id, __v: _version, ...fields } = plain;
  return { ...fields, id: String(plain.id ?? _id ?? "") } as T;
}

function documentId(document: unknown): string {
  const plain = toPlain(document);
  return String(plain._id ?? plain.id ?? "");
}

function readString(document: unknown, key: string, fallback = ""): string {
  const value = toPlain(document)[key];
  return typeof value === "string" ? value : fallback;
}

function readStringArray(document: unknown, key: string): string[] {
  const value = toPlain(document)[key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function toViewer(document: unknown): UserAccount {
  const plain = toPlain(document);
  const roles = readStringArray(plain, "roles").filter((role): role is "artist" | "client" => role === "artist" || role === "client");
  const safeRoles = roles.length > 0 ? roles : ["client" as const];
  const activeRole = readString(plain, "activeRole");
  return {
    id: String(plain.clerkUserId ?? plain._id ?? ""),
    email: readString(plain, "email"),
    displayName: readString(plain, "displayName"),
    phone: readString(plain, "phone"),
    city: readString(plain, "city"),
    avatarUrl: readString(plain, "avatarUrl"),
    emailVerified: plain.emailVerified === true,
    roles: safeRoles,
    activeRole: safeRoles.includes(activeRole as "artist" | "client") ? activeRole as "artist" | "client" : safeRoles[0]!,
    onboarding: {
      artist: readString(plain, "onboardingArtist", "not_started") as UserAccount["onboarding"]["artist"],
      client: readString(plain, "onboardingClient", "not_started") as UserAccount["onboarding"]["client"],
    },
    authProvider: "appwrite",
    isSample: false,
    createdAt: plain.createdAt instanceof Date ? plain.createdAt.toISOString() : readString(plain, "createdAt"),
  };
}

function toSettings(document: unknown): MarketplaceSnapshot["settings"] {
  const plain = toPlain(document);
  return {
    userId: readString(plain, "userId"),
    notifications: {
      email: plain.notifEmail !== false,
      messages: plain.notifMessages !== false,
      proposals: plain.notifProposals !== false,
      bookings: plain.notifBookings !== false,
      marketing: plain.notifMarketing === true,
    },
    profileVisibility: readString(plain, "profileVisibility", "public") as "public" | "hidden",
    showCityOnProfile: plain.showCityOnProfile !== false,
    deactivationRequestedAt: readString(plain, "deactivationRequestedAt") || null,
    blockedUserIds: readStringArray(plain, "blockedUserIds"),
  };
}

function scrubPrivateContactFields<T>(value: T): T {
  if (Array.isArray(value)) return value.map(scrubPrivateContactFields) as T;
  if (typeof value !== "object" || value === null) return value;
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === "email" || key === "phone" || key === "clientEmail" || key === "artistEmail") continue;
    result[key] = scrubPrivateContactFields(child);
  }
  return result as T;
}

async function threadRecords(
  conversationIds: readonly string[],
  model: typeof MessageModel | typeof ProposalModel,
  limit: number,
): Promise<Map<string, PlainDocument[]>> {
  const result = new Map<string, PlainDocument[]>();
  if (conversationIds.length === 0) return result;
  const groups = await Promise.all(conversationIds.map(async (conversationId) => {
    const docs = await model.find({ conversationId }).sort({ createdAt: -1 }).limit(limit).lean().exec();
    return [conversationId, docs.map((doc) => toPlain(doc))] as const;
  }));
  for (const [conversationId, docs] of groups) result.set(conversationId, docs);
  return result;
}

export async function buildSnapshot(clerkUserId: string | null): Promise<MarketplaceSnapshot> {
  const viewerDocument = clerkUserId
    ? await UserModel.findOne({ clerkUserId, status: "active" }).lean().exec()
    : null;
  if (clerkUserId && !viewerDocument) throw new DomainError("not_found", "Your account could not be found.");
  const viewer = viewerDocument ? toViewer(viewerDocument) : null;
  const viewerRoles = new Set(viewer?.roles ?? []);
  const userId = viewer ? viewer.id : null;

  const [settings, clientProfile, artists, gigs, conversations, bookings, notifications, savedArtists, reviews, supportTickets, ownedGigs] = await Promise.all([
    userId ? UserSettingsModel.findOne({ userId }).lean().exec() : null,
    userId && viewerRoles.has("client") ? ClientProfileModel.findOne({ userId }).lean().exec() : null,
    ArtistProfileModel.find(userId
      ? { $or: [{ status: "published" }, { ownerUserId: userId }] }
      : { status: "published" })
      .sort({ createdAt: -1 }).limit(ARTIST_LIMIT).lean().exec(),
    GigModel.find(userId
      ? { $or: [{ status: "open", reviewStatus: "approved" }, { clientId: userId }] }
      : { status: "open", reviewStatus: "approved" })
      .sort({ createdAt: -1 }).limit(GIG_LIMIT).lean().exec(),
    userId ? ConversationModel.find({ $or: [{ clientUserId: userId }, { artistUserId: userId }] })
      .sort({ updatedAt: -1 }).limit(CONVERSATION_LIMIT).lean().exec() : [],
    userId ? BookingModel.find({ $or: [{ clientUserId: userId }, { artistUserId: userId }] })
      .sort({ updatedAt: -1 }).limit(BOOKING_LIMIT).lean().exec() : [],
    userId ? NotificationModel.find({ userId }).sort({ createdAt: -1 }).limit(NOTIFICATION_LIMIT).lean().exec() : [],
    userId ? SavedArtistModel.find({ userId }).sort({ createdAt: -1 }).limit(500).lean().exec() : [],
    ReviewModel.find(userId
      ? { $or: [{ status: "published" }, { reviewerUserId: userId }] }
      : { status: "published" })
      .sort({ createdAt: -1 }).limit(REVIEW_LIMIT).lean().exec(),
    userId ? SupportTicketModel.find({ userId }).sort({ createdAt: -1 }).limit(SUPPORT_TICKET_LIMIT).lean().exec() : [],
    userId && viewerRoles.has("client") ? GigModel.find({ clientId: userId }, { _id: 1 }).sort({ createdAt: -1 }).limit(GIG_LIMIT).lean().exec() : [],
  ]);

  const artistIds = artists.map(documentId);
  const conversationIds = conversations.map(documentId);
  const ownedGigIds = ownedGigs.map(documentId);
  const [packages, portfolio, availability, artistApplications, clientApplications, threadMessages, threadProposals] = await Promise.all([
    artistIds.length ? ServicePackageModel.find({ artistProfileId: { $in: artistIds } })
      .sort({ sortOrder: 1 }).limit(RELATED_ROW_LIMIT).lean().exec() : [],
    artistIds.length ? PortfolioItemModel.find({ artistProfileId: { $in: artistIds } })
      .sort({ sortOrder: 1 }).limit(RELATED_ROW_LIMIT).lean().exec() : [],
    artistIds.length ? AvailabilityBlockModel.find({ artistProfileId: { $in: artistIds } })
      .sort({ date: 1 }).limit(RELATED_ROW_LIMIT).lean().exec() : [],
    userId && viewerRoles.has("artist") ? ApplicationModel.find({ artistUserId: userId })
      .sort({ createdAt: -1 }).limit(APPLICATION_LIMIT).lean().exec() : [],
    ownedGigIds.length ? ApplicationModel.find({ gigId: { $in: ownedGigIds } })
      .sort({ createdAt: -1 }).limit(APPLICATION_LIMIT).lean().exec() : [],
    threadRecords(conversationIds, MessageModel, THREAD_MESSAGE_LIMIT),
    threadRecords(conversationIds, ProposalModel, THREAD_PROPOSAL_LIMIT),
  ]);

  const relatedByArtist = (records: unknown[]) => {
    const map = new Map<string, unknown[]>();
    for (const record of records) {
      const artistId = readString(record, "artistProfileId");
      const items = map.get(artistId) ?? [];
      items.push(record);
      map.set(artistId, items);
    }
    return map;
  };
  const packagesByArtist = relatedByArtist(packages);
  const portfolioByArtist = relatedByArtist(portfolio);
  const availabilityByArtist = relatedByArtist(availability);
  const publicAndOwnArtists = artists.map((artist) => {
    const artistId = documentId(artist);
    return {
      ...toApiRecord<Record<string, unknown>>(artist),
      packages: (packagesByArtist.get(artistId) ?? []).map((item) => toApiRecord(item)),
      portfolio: (portfolioByArtist.get(artistId) ?? []).map((item) => toApiRecord(item)),
      unavailableDates: (availabilityByArtist.get(artistId) ?? []).map((item) => readString(item, "date")).filter(Boolean),
    };
  });
  const myArtistProfile = userId
    ? publicAndOwnArtists.find((artist) => readString(artist, "ownerUserId") === userId) ?? null
    : null;

  const conversationData = conversations.map((conversation) => {
    const conversationId = documentId(conversation);
    const messages = (threadMessages.get(conversationId) ?? [])
      .sort((a, b) => readString(b, "createdAt").localeCompare(readString(a, "createdAt")))
      .map((item) => toApiRecord(item));
    const proposals = (threadProposals.get(conversationId) ?? [])
      .sort((a, b) => Number(toPlain(b).version ?? 0) - Number(toPlain(a).version ?? 0))
      .map((item) => toApiRecord(item));
    return { ...toApiRecord<Record<string, unknown>>(conversation), messages, proposals };
  });

  const applicationData = [...artistApplications, ...clientApplications];
  const uniqueApplications = [...new Map(applicationData.map((item) => [documentId(item), item])).values()];

  return {
    viewer,
    settings: settings ? toSettings(settings) : null,
    artists: scrubPrivateContactFields(publicAndOwnArtists) as MarketplaceSnapshot["artists"],
    myArtistProfile: myArtistProfile as MarketplaceSnapshot["myArtistProfile"],
    myClientProfile: clientProfile ? toApiRecord(clientProfile) as MarketplaceSnapshot["myClientProfile"] : null,
    gigs: scrubPrivateContactFields(gigs.map(toApiRecord)) as MarketplaceSnapshot["gigs"],
    applications: scrubPrivateContactFields(uniqueApplications.map(toApiRecord)) as MarketplaceSnapshot["applications"],
    conversations: scrubPrivateContactFields(conversationData) as MarketplaceSnapshot["conversations"],
    bookings: scrubPrivateContactFields(bookings.map(toApiRecord)) as MarketplaceSnapshot["bookings"],
    notifications: notifications.map(toApiRecord) as MarketplaceSnapshot["notifications"],
    savedArtistIds: savedArtists.map((item) => readString(item, "artistProfileId")).filter(Boolean),
    reviews: scrubPrivateContactFields(reviews.map(toApiRecord)) as MarketplaceSnapshot["reviews"],
    supportTickets: supportTickets.map(toApiRecord) as MarketplaceSnapshot["supportTickets"],
  };
}

import { DomainError } from "./_shared/domain/errors";
import type {
  ArtistProfile,
  BookingRecord,
  ChatMessage,
  ClientProfile,
  ConversationThread,
  EventGig,
  GigApplication,
  MarketplaceNotification,
  MarketplaceRole,
  PortfolioItem,
  ProposalVersion,
  Review,
  ServicePackage,
  SupportTicket,
  UserAccount,
  UserSettings,
} from "./_shared/types/marketplace";
import { getErrorCode, type AppwriteUser, type Database, type DbRow, type RowQuery } from "./db";

export interface MarketplaceSnapshot {
  viewer: UserAccount | null;
  settings: UserSettings | null;
  artists: ArtistProfile[];
  myArtistProfile: ArtistProfile | null;
  myClientProfile: ClientProfile | null;
  gigs: EventGig[];
  applications: GigApplication[];
  conversations: ConversationThread[];
  bookings: BookingRecord[];
  notifications: MarketplaceNotification[];
  savedArtistIds: string[];
  reviews: Review[];
  supportTickets: SupportTicket[];
}

interface SnapshotContext {
  db: Database;
  userId: string | null;
}

const MAX_ROWS = 5_000;
const EMPTY_ROW = {} as DbRow;

function stringValue(row: DbRow, key: string, fallback = ""): string {
  return typeof row[key] === "string" ? row[key] as string : fallback;
}

function numberValue(row: DbRow, key: string, fallback = 0): number {
  return typeof row[key] === "number" ? row[key] as number : fallback;
}

function nullableNumber(row: DbRow, key: string): number | null {
  return typeof row[key] === "number" ? row[key] as number : null;
}

function booleanValue(row: DbRow, key: string, fallback = false): boolean {
  return typeof row[key] === "boolean" ? row[key] as boolean : fallback;
}

function stringArray(row: DbRow, key: string): string[] {
  const value = row[key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function rowId(row: DbRow): string {
  return stringValue(row, "$id");
}

function sortOrder(row: DbRow): number {
  return numberValue(row, "sortOrder");
}

function uniqueRows(rows: readonly DbRow[]): DbRow[] {
  return [...new Map(rows.map((row) => [rowId(row), row])).values()];
}

function equals(attribute: string, ...values: string[]): RowQuery["equal"] {
  return [{ attribute, values }];
}

async function listRowsByIds(
  db: Database,
  tableId: string,
  attribute: string,
  ids: readonly string[],
  limit = MAX_ROWS,
): Promise<DbRow[]> {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (uniqueIds.length === 0) return [];
  const batches: string[][] = [];
  for (let offset = 0; offset < uniqueIds.length; offset += 100) {
    batches.push(uniqueIds.slice(offset, offset + 100));
  }
  const resultSets = await Promise.all(
    batches.map((values) => db.listRows(tableId, { equal: equals(attribute, ...values), limit })),
  );
  return uniqueRows(resultSets.flat()).slice(0, limit);
}

async function optionalRow(db: Database, tableId: string, id: string): Promise<DbRow | null> {
  try {
    return await db.getRow(tableId, id);
  } catch (error) {
    if (getErrorCode(error) === 404) return null;
    throw error;
  }
}

export function mapViewer(row: DbRow | null, account: AppwriteUser | null, userId: string): UserAccount | null {
  if (!row && !account) return null;
  if (row && row.status !== undefined && row.status !== "active") return null;

  const userRow = row ?? EMPTY_ROW;
  const allowedRoles = stringArray(userRow, "roles")
    .filter((role): role is MarketplaceRole => role === "artist" || role === "client");
  const roles: MarketplaceRole[] = allowedRoles.length > 0 ? allowedRoles : ["client"];
  const storedActiveRole = stringValue(userRow, "activeRole");
  return {
    id: userId,
    email: account?.email || stringValue(userRow, "email"),
    displayName: stringValue(userRow, "displayName", account?.name || "Cultgig member"),
    phone: stringValue(userRow, "phone", account?.phone ?? ""),
    city: stringValue(userRow, "city"),
    avatarUrl: stringValue(userRow, "avatarUrl"),
    emailVerified: account?.emailVerification ?? booleanValue(userRow, "emailVerified"),
    roles,
    activeRole: roles.includes(storedActiveRole as MarketplaceRole) ? storedActiveRole as MarketplaceRole : roles[0]!,
    onboarding: {
      artist: stringValue(userRow, "onboardingArtist", "not_started") as UserAccount["onboarding"]["artist"],
      client: stringValue(userRow, "onboardingClient", "not_started") as UserAccount["onboarding"]["client"],
    },
    authProvider: "appwrite",
    isSample: false,
    createdAt: account?.createdAt || stringValue(userRow, "createdAt"),
  };
}

function mapSettings(row: DbRow | null, userId: string, user: DbRow | null): UserSettings {
  const settings = row ?? EMPTY_ROW;
  return {
    userId,
    notifications: {
      email: booleanValue(settings, "notifEmail", true),
      messages: booleanValue(settings, "notifMessages", true),
      proposals: booleanValue(settings, "notifProposals", true),
      bookings: booleanValue(settings, "notifBookings", true),
      marketing: booleanValue(settings, "notifMarketing"),
    },
    profileVisibility: stringValue(settings, "profileVisibility", "public") as UserSettings["profileVisibility"],
    showCityOnProfile: booleanValue(settings, "showCityOnProfile", true),
    deactivationRequestedAt: stringValue(settings, "deactivationRequestedAt") ||
      stringValue(user ?? EMPTY_ROW, "deactivationRequestedAt") ||
      null,
    blockedUserIds: stringArray(settings, "blockedUserIds"),
  };
}

function mapClientProfile(row: DbRow | null): ClientProfile | null {
  if (!row) return null;
  return {
    userId: stringValue(row, "userId"),
    accountType: stringValue(row, "accountType", "individual") as ClientProfile["accountType"],
    organisationName: stringValue(row, "organisationName"),
    organisationRole: stringValue(row, "organisationRole"),
    website: stringValue(row, "website"),
    hiringInterests: stringArray(row, "hiringInterests") as ClientProfile["hiringInterests"],
    typicalEventTypes: stringArray(row, "typicalEventTypes"),
    typicalBudgetInr: nullableNumber(row, "typicalBudgetInr"),
    updatedAt: stringValue(row, "updatedAt"),
  };
}

function mapServicePackage(row: DbRow): ServicePackage {
  return {
    id: rowId(row),
    title: stringValue(row, "title"),
    description: stringValue(row, "description"),
    category: stringValue(row, "category") as ServicePackage["category"],
    format: stringValue(row, "format") as ServicePackage["format"],
    pricingMode: stringValue(row, "pricingMode") as ServicePackage["pricingMode"],
    duration: stringValue(row, "duration"),
    inclusions: stringArray(row, "inclusions"),
    exclusions: stringArray(row, "exclusions"),
    priceInr: nullableNumber(row, "priceInr"),
  };
}

function mapPortfolioItem(row: DbRow): PortfolioItem {
  return {
    id: rowId(row),
    type: stringValue(row, "type") as PortfolioItem["type"],
    title: stringValue(row, "title"),
    caption: stringValue(row, "caption"),
    mediaUrl: stringValue(row, "mediaUrl"),
    featured: booleanValue(row, "featured"),
    ownershipConfirmed: booleanValue(row, "ownershipConfirmed"),
  };
}

function mapArtistProfile(
  row: DbRow,
  packages: readonly DbRow[],
  portfolio: readonly DbRow[],
  availability: readonly DbRow[],
): ArtistProfile {
  return {
    id: rowId(row),
    ownerUserId: stringValue(row, "ownerUserId"),
    slug: stringValue(row, "slug"),
    isSample: booleanValue(row, "isSample"),
    published: booleanValue(row, "published"),
    displayName: stringValue(row, "displayName"),
    tagline: stringValue(row, "tagline"),
    primaryCategory: stringValue(row, "primaryCategory") as ArtistProfile["primaryCategory"],
    secondaryCategories: stringArray(row, "secondaryCategories") as ArtistProfile["secondaryCategories"],
    city: stringValue(row, "city"),
    travelCities: stringArray(row, "travelCities"),
    travelRadiusKm: numberValue(row, "travelRadiusKm"),
    workingMode: stringValue(row, "workingMode") as ArtistProfile["workingMode"],
    artistFormat: stringValue(row, "artistFormat") as ArtistProfile["artistFormat"],
    pricingMode: stringValue(row, "pricingMode") as ArtistProfile["pricingMode"],
    startingPriceInr: nullableNumber(row, "startingPriceInr"),
    priceMaxInr: nullableNumber(row, "priceMaxInr"),
    experienceYears: numberValue(row, "experienceYears"),
    languages: stringArray(row, "languages"),
    bio: stringValue(row, "bio"),
    equipmentNotes: stringValue(row, "equipmentNotes"),
    unavailableDates: availability.map((block) => stringValue(block, "date")).filter(Boolean).sort(),
    avatarUrl: stringValue(row, "avatarUrl"),
    avatarAlt: stringValue(row, "avatarAlt"),
    coverUrl: stringValue(row, "coverUrl"),
    coverAlt: stringValue(row, "coverAlt"),
    portfolio: [...portfolio].sort((a, b) => sortOrder(a) - sortOrder(b)).map(mapPortfolioItem),
    packages: [...packages].sort((a, b) => sortOrder(a) - sortOrder(b)).map(mapServicePackage),
    createdAt: stringValue(row, "createdAt"),
    updatedAt: stringValue(row, "updatedAt"),
  };
}

async function buildArtistProfiles(db: Database, profiles: readonly DbRow[]): Promise<ArtistProfile[]> {
  if (profiles.length === 0) return [];
  const profileIds = profiles.map(rowId);
  const [packages, portfolio, availability] = await Promise.all([
    listRowsByIds(db, "servicePackages", "artistProfileId", profileIds),
    listRowsByIds(db, "portfolioItems", "artistProfileId", profileIds),
    listRowsByIds(db, "availabilityBlocks", "artistProfileId", profileIds),
  ]);
  return profiles.map((profile) => {
    const id = rowId(profile);
    return mapArtistProfile(
      profile,
      packages.filter((row) => row.artistProfileId === id),
      portfolio.filter((row) => row.artistProfileId === id),
      availability.filter((row) => row.artistProfileId === id),
    );
  });
}

function mapGig(row: DbRow): EventGig {
  return {
    id: rowId(row),
    isSample: booleanValue(row, "isSample"),
    clientId: stringValue(row, "clientId"),
    clientDisplayName: stringValue(row, "clientDisplayName"),
    clientType: stringValue(row, "clientType") as EventGig["clientType"],
    title: stringValue(row, "title"),
    category: stringValue(row, "category") as EventGig["category"],
    eventType: stringValue(row, "eventType"),
    description: stringValue(row, "description"),
    eventDate: stringValue(row, "eventDate"),
    startTime: stringValue(row, "startTime"),
    endTime: stringValue(row, "endTime"),
    city: stringValue(row, "city"),
    venueArea: stringValue(row, "venueArea"),
    workingMode: stringValue(row, "workingMode") as EventGig["workingMode"],
    artistsNeeded: numberValue(row, "artistsNeeded"),
    durationSummary: stringValue(row, "durationSummary"),
    requirements: stringValue(row, "requirements"),
    deliverables: stringValue(row, "deliverables"),
    specialInstructions: stringValue(row, "specialInstructions"),
    references: stringValue(row, "references"),
    equipmentAndSpaceNotes: stringValue(row, "equipmentAndSpaceNotes"),
    budgetMode: stringValue(row, "budgetMode") as EventGig["budgetMode"],
    budgetMinInr: nullableNumber(row, "budgetMinInr"),
    budgetMaxInr: nullableNumber(row, "budgetMaxInr"),
    travelCovered: booleanValue(row, "travelCovered"),
    applicationDeadline: stringValue(row, "applicationDeadline"),
    experiencePreference: stringValue(row, "experiencePreference"),
    locationPreference: stringValue(row, "locationPreference"),
    status: stringValue(row, "status") as EventGig["status"],
    createdAt: stringValue(row, "createdAt"),
    updatedAt: stringValue(row, "updatedAt"),
  };
}

function mapApplication(row: DbRow): GigApplication {
  return {
    id: rowId(row),
    gigId: stringValue(row, "gigId"),
    artistProfileId: stringValue(row, "artistProfileId"),
    artistUserId: stringValue(row, "artistUserId"),
    message: stringValue(row, "message"),
    quotedAmountPaise: numberValue(row, "quotedAmountPaise"),
    scopeSummary: stringValue(row, "scopeSummary"),
    portfolioItemIds: stringArray(row, "portfolioItemIds"),
    availabilityConfirmed: booleanValue(row, "availabilityConfirmed"),
    travelCostPaise: numberValue(row, "travelCostPaise"),
    equipmentNotes: stringValue(row, "equipmentNotes"),
    validUntil: stringValue(row, "validUntil"),
    status: stringValue(row, "status") as GigApplication["status"],
    conversationId: stringValue(row, "conversationId") || null,
    createdAt: stringValue(row, "createdAt"),
    updatedAt: stringValue(row, "updatedAt"),
  };
}

function mapMessage(row: DbRow): ChatMessage {
  return {
    id: rowId(row),
    conversationId: stringValue(row, "conversationId"),
    senderUserId: stringValue(row, "senderUserId") || null,
    senderRole: stringValue(row, "senderRole") as ChatMessage["senderRole"],
    senderName: stringValue(row, "senderName"),
    body: stringValue(row, "body"),
    proposalId: stringValue(row, "proposalId") || null,
    createdAt: stringValue(row, "createdAt"),
  };
}

function mapProposal(row: DbRow): ProposalVersion {
  return {
    id: rowId(row),
    conversationId: stringValue(row, "conversationId"),
    version: numberValue(row, "version"),
    proposedByUserId: stringValue(row, "proposedByUserId"),
    proposedByRole: stringValue(row, "proposedByRole") as ProposalVersion["proposedByRole"],
    proposedByName: stringValue(row, "proposedByName"),
    amountPaise: numberValue(row, "amountPaise"),
    currency: stringValue(row, "currency", "INR") as "INR",
    eventDate: stringValue(row, "eventDate"),
    duration: stringValue(row, "duration"),
    deliverables: stringValue(row, "deliverables"),
    inclusions: stringArray(row, "inclusions"),
    exclusions: stringArray(row, "exclusions"),
    travelNotes: stringValue(row, "travelNotes"),
    cancellationTerms: stringValue(row, "cancellationTerms"),
    validUntil: stringValue(row, "validUntil"),
    status: stringValue(row, "status") as ProposalVersion["status"],
    respondsToProposalId: stringValue(row, "respondsToProposalId") || null,
    createdAt: stringValue(row, "createdAt"),
    respondedAt: stringValue(row, "respondedAt") || null,
  };
}

function mapConversation(
  row: DbRow,
  messages: readonly DbRow[],
  proposals: readonly DbRow[],
): ConversationThread {
  return {
    id: rowId(row),
    isSample: booleanValue(row, "isSample"),
    subject: stringValue(row, "subject"),
    clientUserId: stringValue(row, "clientUserId"),
    clientName: stringValue(row, "clientName"),
    artistUserId: stringValue(row, "artistUserId"),
    artistProfileId: stringValue(row, "artistProfileId"),
    artistName: stringValue(row, "artistName"),
    artistSlug: stringValue(row, "artistSlug"),
    category: stringValue(row, "category") as ConversationThread["category"],
    city: stringValue(row, "city"),
    gigId: stringValue(row, "gigId") || null,
    applicationId: stringValue(row, "applicationId") || null,
    inquiry: parseJson(row.inquiry, null),
    bookingId: stringValue(row, "bookingId") || null,
    messages: messages.map(mapMessage).reverse(),
    proposals: proposals.map(mapProposal).sort((a, b) => a.version - b.version),
    lastReadAt: parseJson(row.lastReadAt, {}),
    createdAt: stringValue(row, "createdAt"),
    updatedAt: stringValue(row, "updatedAt"),
  };
}

function mapBooking(row: DbRow): BookingRecord {
  return {
    id: rowId(row),
    isSample: booleanValue(row, "isSample"),
    conversationId: stringValue(row, "conversationId"),
    gigId: stringValue(row, "gigId") || null,
    title: stringValue(row, "title"),
    clientUserId: stringValue(row, "clientUserId"),
    clientName: stringValue(row, "clientName"),
    artistUserId: stringValue(row, "artistUserId"),
    artistProfileId: stringValue(row, "artistProfileId"),
    artistName: stringValue(row, "artistName"),
    artistSlug: stringValue(row, "artistSlug"),
    acceptedProposalId: stringValue(row, "acceptedProposalId"),
    acceptedProposalVersion: numberValue(row, "acceptedProposalVersion"),
    grossAmountPaise: numberValue(row, "grossAmountPaise"),
    platformFeePaise: numberValue(row, "platformFeePaise"),
    artistSharePaise: numberValue(row, "artistSharePaise"),
    currency: stringValue(row, "currency", "INR") as "INR",
    eventDate: stringValue(row, "eventDate"),
    city: stringValue(row, "city"),
    duration: stringValue(row, "duration"),
    deliverables: stringValue(row, "deliverables"),
    inclusions: stringArray(row, "inclusions"),
    exclusions: stringArray(row, "exclusions"),
    cancellationTerms: stringValue(row, "cancellationTerms"),
    status: stringValue(row, "status") as BookingRecord["status"],
    paymentStatus: stringValue(row, "paymentStatus") as BookingRecord["paymentStatus"],
    cancellationReason: stringValue(row, "cancellationReason") || null,
    timeline: parseJson(row.timeline, []),
    createdAt: stringValue(row, "createdAt"),
    updatedAt: stringValue(row, "updatedAt"),
  };
}

function mapNotification(row: DbRow): MarketplaceNotification {
  return {
    id: rowId(row),
    userId: stringValue(row, "userId"),
    kind: stringValue(row, "kind") as MarketplaceNotification["kind"],
    title: stringValue(row, "title"),
    detail: stringValue(row, "detail"),
    path: stringValue(row, "path"),
    read: booleanValue(row, "read"),
    createdAt: stringValue(row, "createdAt"),
  };
}

function mapReview(row: DbRow): Review {
  return {
    id: rowId(row),
    bookingId: stringValue(row, "bookingId"),
    reviewerUserId: stringValue(row, "reviewerUserId"),
    reviewerName: stringValue(row, "reviewerName"),
    artistProfileId: stringValue(row, "artistProfileId"),
    ratings: {
      overall: numberValue(row, "ratingOverall"),
      professionalism: numberValue(row, "ratingProfessionalism"),
      communication: numberValue(row, "ratingCommunication"),
      quality: numberValue(row, "ratingQuality"),
      punctuality: numberValue(row, "ratingPunctuality"),
    },
    text: stringValue(row, "text"),
    status: stringValue(row, "status") as Review["status"],
    isSample: booleanValue(row, "isSample"),
    createdAt: stringValue(row, "createdAt"),
  };
}

function mapSupportTicket(row: DbRow): SupportTicket {
  return {
    id: rowId(row),
    userId: stringValue(row, "userId") || null,
    issueType: stringValue(row, "issueType") as SupportTicket["issueType"],
    bookingReference: stringValue(row, "bookingReference"),
    name: stringValue(row, "name"),
    email: stringValue(row, "email"),
    message: stringValue(row, "message"),
    status: stringValue(row, "status") as SupportTicket["status"],
    createdAt: stringValue(row, "createdAt"),
  };
}

function combineReviews(publicReviews: readonly DbRow[], ownReviews: readonly DbRow[]): Review[] {
  return uniqueRows([...publicReviews, ...ownReviews]).map(mapReview);
}

function emptySnapshot(): MarketplaceSnapshot {
  return {
    viewer: null,
    settings: null,
    artists: [],
    myArtistProfile: null,
    myClientProfile: null,
    gigs: [],
    applications: [],
    conversations: [],
    bookings: [],
    notifications: [],
    savedArtistIds: [],
    reviews: [],
    supportTickets: [],
  };
}

export async function createSnapshot({ db, userId }: SnapshotContext): Promise<MarketplaceSnapshot> {
  const [publishedProfiles, publicGigs, publicReviews] = await Promise.all([
    db.listRows("artistProfiles", {
      equal: [
        { attribute: "status", values: ["published"] },
        { attribute: "published", values: [true] },
      ],
      orderDesc: "createdAt",
      limit: 200,
    }),
    db.listRows("gigs", {
      equal: [
        { attribute: "status", values: ["open"] },
        { attribute: "reviewStatus", values: ["approved"] },
      ],
      orderDesc: "createdAt",
      limit: 200,
    }),
    db.listRows("reviews", {
      equal: [{ attribute: "status", values: ["published"] }],
      orderDesc: "createdAt",
      limit: MAX_ROWS,
    }),
  ]);

  let viewer: UserAccount | null = null;
  let settings: UserSettings | null = null;
  let myArtistRow: DbRow | null = null;
  let myClientProfile: ClientProfile | null = null;
  let ownGigRows: DbRow[] = [];
  let ownApplicationRows: DbRow[] = [];
  let ownConversations: DbRow[] = [];
  let ownBookings: DbRow[] = [];
  let notifications: DbRow[] = [];
  let savedArtistRows: DbRow[] = [];
  let ownReviewRows: DbRow[] = [];
  let supportTickets: DbRow[] = [];

  if (userId) {
    const [userRow, appwriteUser] = await Promise.all([
      optionalRow(db, "users", userId),
      db.getAppwriteUser(userId).catch((error: unknown) => {
        if (getErrorCode(error) === 404) return null;
        throw error;
      }),
    ]);
    viewer = mapViewer(userRow, appwriteUser, userId);

    if (viewer) {
      const [settingsRow, artistRows, clientRows, gigs, artistApplications, clientConversations, artistConversations, clientBookings, artistBookings, ownNotifications, saved, ownReviews, ownTickets] = await Promise.all([
        optionalRow(db, "userSettings", userId),
        db.listRows("artistProfiles", { equal: equals("ownerUserId", userId), limit: 1 }),
        db.listRows("clientProfiles", { equal: equals("userId", userId), limit: 1 }),
        db.listRows("gigs", {
          equal: equals("clientId", userId),
          orderDesc: "createdAt",
          limit: MAX_ROWS,
        }),
        db.listRows("applications", { equal: equals("artistUserId", userId), limit: MAX_ROWS }),
        db.listRows("conversations", { equal: equals("clientUserId", userId), orderDesc: "updatedAt", limit: MAX_ROWS }),
        db.listRows("conversations", { equal: equals("artistUserId", userId), orderDesc: "updatedAt", limit: MAX_ROWS }),
        db.listRows("bookings", { equal: equals("clientUserId", userId), limit: MAX_ROWS }),
        db.listRows("bookings", { equal: equals("artistUserId", userId), limit: MAX_ROWS }),
        db.listRows("notifications", { equal: equals("userId", userId), orderDesc: "createdAt", limit: 100 }),
        db.listRows("savedArtists", { equal: equals("userId", userId), limit: MAX_ROWS }),
        db.listRows("reviews", { equal: equals("reviewerUserId", userId), limit: MAX_ROWS }),
        db.listRows("supportTickets", { equal: equals("userId", userId), orderDesc: "createdAt", limit: MAX_ROWS }),
      ]);
      settings = mapSettings(settingsRow, userId, userRow);
      myArtistRow = artistRows[0] ?? null;
      myClientProfile = mapClientProfile(clientRows[0] ?? null);
      ownGigRows = gigs;
      ownApplicationRows = artistApplications;
      ownConversations = uniqueRows([...clientConversations, ...artistConversations]);
      ownBookings = uniqueRows([...clientBookings, ...artistBookings]);
      notifications = ownNotifications.slice(0, 100);
      savedArtistRows = saved;
      ownReviewRows = ownReviews;
      supportTickets = ownTickets;
    }
  }

  const allProfileRows = uniqueRows([
    ...publishedProfiles,
    ...(myArtistRow ? [myArtistRow] : []),
  ]);
  const ownerIds = [...new Set(allProfileRows.map((row) => stringValue(row, "ownerUserId")).filter(Boolean))];
  const [ownerSettings, ownerUsers] = ownerIds.length
    ? await Promise.all([
      listRowsByIds(db, "userSettings", "userId", ownerIds),
      listRowsByIds(db, "users", "$id", ownerIds),
    ])
    : [[], []];
  const hiddenOwnerIds = new Set([
    ...ownerSettings
      .filter((row) => row.profileVisibility === "hidden")
      .map((row) => stringValue(row, "userId")),
    ...ownerUsers
      .filter((row) => row.status !== "active" || Boolean(row.deactivationRequestedAt))
      .map(rowId),
  ]);
  const visiblePublicProfiles = publishedProfiles.filter((row) =>
    row.status === "published" &&
    row.published === true &&
    !hiddenOwnerIds.has(stringValue(row, "ownerUserId")),
  );
  const artistRows = uniqueRows([
    ...visiblePublicProfiles,
    ...(myArtistRow ? [myArtistRow] : []),
  ]);

  const [artists, myProfileResult] = await Promise.all([
    buildArtistProfiles(db, artistRows),
    myArtistRow ? buildArtistProfiles(db, [myArtistRow]) : Promise.resolve([]),
  ]);
  const profileById = new Map(artists.map((profile) => [profile.id, profile]));
  const myArtistProfile = myArtistRow ? profileById.get(rowId(myArtistRow)) ?? myProfileResult[0] ?? null : null;

  const ownGigIds = ownGigRows.map(rowId);
  const clientApplications = await listRowsByIds(db, "applications", "gigId", ownGigIds);
  const applications = uniqueRows([...ownApplicationRows, ...clientApplications]).map(mapApplication);

  const conversations = await Promise.all(ownConversations.map(async (conversation) => {
    const id = rowId(conversation);
    const [messages, proposals] = await Promise.all([
      db.listRows("messages", {
        equal: equals("conversationId", id),
        orderDesc: "createdAt",
        limit: 200,
      }),
      db.listRows("proposals", {
        equal: equals("conversationId", id),
        orderDesc: "version",
        limit: MAX_ROWS,
      }),
    ]);
    return mapConversation(conversation, messages, proposals);
  }));
  conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const gigs = uniqueRows([...publicGigs, ...ownGigRows]).map(mapGig);
  const bookings = uniqueRows(ownBookings).map(mapBooking)
    .sort((a, b) => a.eventDate.localeCompare(b.eventDate));
  const reviews = combineReviews(publicReviews, ownReviewRows);
  const ownSupportTickets = supportTickets.map(mapSupportTicket);

  if (userId && !viewer) {
    return {
      ...emptySnapshot(),
      artists,
      gigs,
      reviews,
    };
  }
  if (!viewer) {
    return {
      ...emptySnapshot(),
      artists,
      gigs: publicGigs.map(mapGig),
      reviews: publicReviews.map(mapReview),
    };
  }

  return {
    viewer,
    settings,
    artists,
    myArtistProfile,
    myClientProfile,
    gigs,
    applications,
    conversations,
    bookings,
    notifications: notifications.map(mapNotification),
    savedArtistIds: savedArtistRows.map((row) => stringValue(row, "artistProfileId")).filter(Boolean),
    reviews,
    supportTickets: ownSupportTickets,
  };
}

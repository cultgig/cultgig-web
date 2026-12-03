import { Types } from "mongoose";
import type { CategorySlug, MarketplaceRole, PortfolioMediaType, ProposalStatus } from "../../../src/types/marketplace";
import type { MarketplaceSnapshot } from "../../../src/services/backend/types";
import { ApplicationModel, ArtistProfileModel, BlockedDateModel, BookingModel, ConversationModel, GigModel, InquiryModel, MessageModel, NotificationModel, OfferModel, PortfolioItemModel, ReviewModel, ServiceModel } from "../models/Marketplace";
import { UserModel } from "../models/User";

type Doc = Record<string, unknown>;

const asDoc = (value: unknown): Doc => (value && typeof value === "object" ? value as Doc : {});
const idOf = (value: unknown): string => value == null ? "" : String(value);
const stringOf = (value: unknown, fallback = ""): string => typeof value === "string" ? value : fallback;
const numberOf = (value: unknown, fallback = 0): number => typeof value === "number" && Number.isFinite(value) ? value : fallback;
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
  if (value === "accepted" || value === "superseded" || value === "expired") return value;
  return "pending";
};

function mapViewer(user: Doc): MarketplaceSnapshot["viewer"] {
  if (!Object.keys(user).length) return null;
  const roles = arrayOf(user.roles).filter((role): role is "artist" | "client" => role === "artist" || role === "client");
  const onboarding = asDoc(user.onboarding);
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
    city: "",
    avatarUrl: stringOf(user.avatarUrl),
    emailVerified: false,
    roles,
    activeRole: roles.includes("artist") && !roles.includes("client") ? "artist" : "client",
    onboarding: { artist: stateFor("artist"), client: stateFor("client") },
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
): MarketplaceSnapshot["artists"][number] {
  const travel = stringOf(profile.travel, "local");
  const workingMode = travel === "remote" ? "remote" : travel === "flexible" ? "both" : "on_site";
  const packages = services.map(mapPackage);
  const profileAvatar = asDoc(profile.avatar);
  const profileCover = asDoc(profile.cover);
  const media = portfolio
    .filter((item) => item.kind !== "link" && item.status === "active")
    .map((item) => ({
      id: idOf(item._id),
      type: (item.kind === "audio" || item.kind === "video" ? item.kind : "image") as PortfolioMediaType,
      title: stringOf(item.title),
      caption: stringOf(item.caption),
      mediaUrl: stringOf(item.url),
      featured: item.isCover === true,
      ownershipConfirmed: false,
    }));
  const prices = packages.flatMap((item) => item.priceInr === null ? [] : [item.priceInr]);
  return {
    id: idOf(profile._id),
    ownerUserId,
    slug: stringOf(profile.slug),
    isSample: false,
    published: profile.status === "published",
    displayName: stringOf(profile.displayName),
    tagline: stringOf(profile.tagline),
    primaryCategory: categoryOf(profile.primaryCategory),
    secondaryCategories: arrayOf(profile.secondaryCategories).map(categoryOf),
    city: stringOf(profile.city),
    travelCities: arrayOf(profile.serviceCities).filter((city): city is string => typeof city === "string"),
    travelRadiusKm: 0,
    workingMode,
    artistFormat: "solo",
    pricingMode: prices.length ? "starting_at" : "quote_required",
    startingPriceInr: prices.length ? Math.min(...prices) : null,
    priceMaxInr: prices.length ? Math.max(...prices) : null,
    experienceYears: numberOf(profile.experienceYears),
    languages: arrayOf(profile.languages).filter((language): language is string => typeof language === "string"),
    bio: stringOf(profile.bio),
    equipmentNotes: "",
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

function mapApplication(application: Doc, user: Doc): MarketplaceSnapshot["applications"][number] {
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
    availabilityConfirmed: false,
    travelCostPaise: 0,
    equipmentNotes: "",
    validUntil,
    status: stringOf(application.status, "submitted") as MarketplaceSnapshot["applications"][number]["status"],
    conversationId: null,
    createdAt: iso(application.createdAt),
    updatedAt: iso(application.updatedAt),
  };
}

function mapNotification(notification: Doc, user: Doc): MarketplaceSnapshot["notifications"][number] {
  const rawType = stringOf(notification.type).toLowerCase();
  const knownKinds = ["message", "application", "shortlist", "proposal", "counter_offer", "offer_accepted", "offer_rejected", "booking", "payment", "reminder", "review"] as const;
  const kind = knownKinds.find((candidate) => rawType.includes(candidate)) ?? "system";
  return {
    id: idOf(notification._id),
    userId: stringOf(user.clerkUserId),
    kind,
    title: stringOf(notification.title),
    detail: stringOf(notification.body),
    path: stringOf(notification.link),
    read: Boolean(notification.readAt),
    createdAt: iso(notification.createdAt),
  };
}

export async function buildSnapshot(clerkUserId: string | null): Promise<MarketplaceSnapshot> {
  const viewerDocument = clerkUserId
    ? await UserModel.findOne({ clerkUserId, status: "active" }).lean().exec()
    : null;
  const viewer = asDoc(viewerDocument);
  const viewerId = viewerDocument ? objectId(idOf(viewer._id)) : null;
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  const [publicProfiles, ownedProfiles, publicGigs, ownedGigs, conversations, bookings, notifications, reviews] = await Promise.all([
    ArtistProfileModel.find({ status: "published" }).sort({ publishedAt: -1, createdAt: -1 }).limit(200).lean().exec(),
    viewerId ? ArtistProfileModel.find({ userId: viewerId }).limit(1).lean().exec() : Promise.resolve([]),
    GigModel.find({ status: "open", expiresAt: { $gt: now } }).sort({ createdAt: -1 }).limit(200).lean().exec(),
    viewerId ? GigModel.find({ clientId: viewerId }).sort({ createdAt: -1 }).limit(200).lean().exec() : Promise.resolve([]),
    viewerId ? ConversationModel.find({ participants: viewerId }).sort({ lastMessageAt: -1 }).limit(100).lean().exec() : Promise.resolve([]),
    viewerId ? BookingModel.find({ $or: [{ clientId: viewerId }, { artistId: viewerId }] }).sort({ createdAt: -1 }).limit(200).lean().exec() : Promise.resolve([]),
    viewerId ? NotificationModel.find({ userId: viewerId }).sort({ createdAt: -1 }).limit(100).lean().exec() : Promise.resolve([]),
    ReviewModel.find(viewerId
      ? { $or: [{ status: "visible" }, { clientId: viewerId }] }
      : { status: "visible" }).sort({ createdAt: -1 }).limit(500).lean().exec(),
  ]);
  const profileDocs = [...publicProfiles, ...ownedProfiles]
    .map(asDoc)
    .filter((profile, index, list) => list.findIndex((candidate) => idOf(candidate._id) === idOf(profile._id)) === index);
  const gigDocs = [...publicGigs, ...ownedGigs]
    .map(asDoc)
    .filter((gig, index, list) => list.findIndex((candidate) => idOf(candidate._id) === idOf(gig._id)) === index);
  const conversationDocs = conversations.map(asDoc);
  const bookingDocs = bookings.map(asDoc);
  const ownedGigIdSet = new Set(ownedGigs.map((gig) => idOf(asDoc(gig)._id)));
  const ownProfileIds = profileDocs.filter((profile) => idOf(profile.userId) === idOf(viewer._id)).map((profile) => idOf(profile._id));
  const ownProfileObjectIds = ownProfileIds.map(objectId).filter((id): id is Types.ObjectId => id !== null);
  const ownGigObjectIds = [...ownedGigIdSet].map(objectId).filter((id): id is Types.ObjectId => id !== null);

  const applicationConditions: Doc[] = [];
  if (ownProfileObjectIds.length) applicationConditions.push({ artistId: { $in: ownProfileObjectIds } });
  if (ownGigObjectIds.length) applicationConditions.push({ gigId: { $in: ownGigObjectIds } });
  const applications = viewerId && applicationConditions.length
    ? await ApplicationModel.find({ $or: applicationConditions }).sort({ createdAt: -1 }).limit(500).lean().exec()
    : [];
  const applicationDocs = applications.map(asDoc);

  const contexts = conversationDocs.map((conversation) => asDoc(conversation.context));
  const gigContextIds = contexts.filter((context) => context.type === "gig").map((context) => objectId(idOf(context.refId))).filter((id): id is Types.ObjectId => id !== null);
  const inquiryContextIds = contexts.filter((context) => context.type === "inquiry").map((context) => objectId(idOf(context.refId))).filter((id): id is Types.ObjectId => id !== null);
  const bookingContextIds = contexts.filter((context) => context.type === "booking").map((context) => objectId(idOf(context.refId))).filter((id): id is Types.ObjectId => id !== null);

  const [contextGigs, contextInquiries, contextBookings] = await Promise.all([
    gigContextIds.length ? GigModel.find({ _id: { $in: gigContextIds } }).lean().exec() : Promise.resolve([]),
    inquiryContextIds.length ? InquiryModel.find({ _id: { $in: inquiryContextIds } }).lean().exec() : Promise.resolve([]),
    bookingContextIds.length ? BookingModel.find({ _id: { $in: bookingContextIds } }).lean().exec() : Promise.resolve([]),
  ]);
  const contextGigDocs = contextGigs.map(asDoc);
  const contextInquiryDocs = contextInquiries.map(asDoc);
  const contextBookingDocs = contextBookings.map(asDoc);
  const conversationParticipantIds = conversationDocs.flatMap((conversation) => arrayOf(conversation.participants).map(idOf));
  const applicationProfileIds = applicationDocs.map((application) => idOf(application.artistId));
  const contextualArtistUserIds = [
    ...conversationParticipantIds,
    ...contextBookingDocs.map((booking) => idOf(booking.artistId)),
  ].map(objectId).filter((id): id is Types.ObjectId => id !== null);
  const contextualArtistProfileIds = contextInquiryDocs.map((inquiry) => objectId(idOf(inquiry.artistId))).filter((id): id is Types.ObjectId => id !== null);
  const appProfileObjectIds = applicationProfileIds.map(objectId).filter((id): id is Types.ObjectId => id !== null);
  const relatedProfiles = viewerId
    ? await ArtistProfileModel.find({
      $or: [
        ...(contextualArtistUserIds.length ? [{ userId: { $in: contextualArtistUserIds } }] : []),
        ...(contextualArtistProfileIds.length ? [{ _id: { $in: contextualArtistProfileIds } }] : []),
        ...(appProfileObjectIds.length ? [{ _id: { $in: appProfileObjectIds } }] : []),
      ],
    }).limit(500).lean().exec()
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
  const userDocs = userObjectIds.length ? (await UserModel.find({ _id: { $in: userObjectIds } }).limit(3_000).lean().exec()).map(asDoc) : [];
  const usersById = new Map(userDocs.map((user) => [idOf(user._id), user]));
  if (viewerDocument) usersById.set(idOf(viewer._id), viewer);
  const profilesById = new Map(allProfileDocs.map((profile) => [idOf(profile._id), profile]));
  const profilesByUserId = new Map(allProfileDocs.map((profile) => [idOf(profile.userId), profile]));
  const profileIdsForListings = profileDocs.map((profile) => objectId(idOf(profile._id))).filter((id): id is Types.ObjectId => id !== null);
  const [services, portfolio, blockedDates] = await Promise.all([
    profileIdsForListings.length ? ServiceModel.find({ artistId: { $in: profileIdsForListings }, isActive: true }).sort({ artistId: 1, createdAt: 1 }).limit(10_000).lean().exec() : Promise.resolve([]),
    profileIdsForListings.length ? PortfolioItemModel.find({ artistId: { $in: profileIdsForListings }, status: "active" }).sort({ artistId: 1, order: 1 }).limit(20_000).lean().exec() : Promise.resolve([]),
    profileIdsForListings.length ? BlockedDateModel.find({ artistId: { $in: profileIdsForListings }, date: { $gte: todayUtc } }).sort({ artistId: 1, date: 1 }).limit(20_000).lean().exec() : Promise.resolve([]),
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
  const artists = profileDocs
    .filter((profile) => idOf(profile.userId) === idOf(viewer._id)
      || (profile.status === "published" && usersById.get(idOf(profile.userId))?.status === "active"))
    .map((profile) => mapArtist(
      profile,
      servicesByArtist.get(idOf(profile._id)) ?? [],
      portfolioByArtist.get(idOf(profile._id)) ?? [],
      datesByArtist.get(idOf(profile._id)) ?? [],
      stringOf(usersById.get(idOf(profile.userId))?.clerkUserId),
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
      return mapApplication(application, usersById.get(idOf(profile.userId)) ?? {});
    });

  const messagesByConversation = new Map<string, Doc[]>();
  const offersByBooking = new Map<string, Doc[]>();
  await Promise.all(conversationDocs.map(async (conversation) => {
    const conversationId = idOf(conversation._id);
    const rows = await MessageModel.find({ conversationId: objectId(conversationId) })
      .sort({ createdAt: -1 }).limit(200).lean().exec();
    messagesByConversation.set(conversationId, rows.map(asDoc).reverse());
  }));
  const offerBookingIds = [...new Set(bookingContextIds.map(String))].map(objectId).filter((id): id is Types.ObjectId => id !== null);
  const offers = offerBookingIds.length ? await OfferModel.find({ bookingId: { $in: offerBookingIds } }).sort({ bookingId: 1, version: 1 }).limit(10_000).lean().exec() : [];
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
    const gig = gigById.get(contextId) ?? {};
    const inquiry = inquiryById.get(contextId) ?? {};
    const booking = bookingById.get(contextId) ?? {};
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
      const senderRole: MarketplaceRole | "system" = senderId === artistMongoId ? "artist" : senderId === clientMongoId ? "client" : "system";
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
    const eventGig = context.type === "gig" ? gig : {};
    const eventInquiry = context.type === "inquiry" ? inquiry : {};
    const eventBooking = context.type === "booking" ? booking : {};
    const conversationArtistProfile = artistProfile ?? {};
    return {
      id: conversationId,
      isSample: false,
      subject: stringOf(eventGig.title, stringOf(eventInquiry.message, "Booking conversation")),
      clientUserId: stringOf(clientUser.clerkUserId),
      clientName: stringOf(clientUser.name),
      artistUserId: stringOf(artistUser.clerkUserId),
      artistProfileId: idOf(conversationArtistProfile._id),
      artistName: stringOf(conversationArtistProfile.displayName, stringOf(artistUser.name)),
      artistSlug: stringOf(conversationArtistProfile.slug),
      category: categoryOf(eventGig.category ?? conversationArtistProfile.primaryCategory),
      city: stringOf(eventGig.city ?? eventInquiry.city ?? eventBooking.city),
      gigId: context.type === "gig" ? contextId : null,
      applicationId: null,
      inquiry: context.type === "inquiry" ? {
        eventTitle: stringOf(eventInquiry.message),
        eventType: "",
        eventDate: dateOnly(eventInquiry.eventDate),
        eventTime: "",
        city: stringOf(eventInquiry.city),
        venue: "",
        duration: "",
        requirements: stringOf(eventInquiry.message),
        estimatedBudgetInr: eventInquiry.budgetPaise == null ? null : paiseToRupees(eventInquiry.budgetPaise),
      } : null,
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
      || (review.status === "visible" && usersById.get(idOf(review.artistId))?.status === "active");
  }).map((row) => {
    const review = asDoc(row);
    const rating = numberOf(review.rating);
    const reviewer = usersById.get(idOf(review.clientId)) ?? {};
    const artistProfile = profileByArtistUserId.get(idOf(review.artistId)) ?? {};
    const status = review.status === "visible" ? "published" : review.status === "reported" ? "reported" : "removed";
    return {
      id: idOf(review._id),
      bookingId: idOf(review.bookingId),
      reviewerUserId: stringOf(reviewer.clerkUserId),
      reviewerName: stringOf(reviewer.name),
      artistProfileId: idOf(artistProfile._id),
      ratings: { overall: rating, professionalism: rating, communication: rating, quality: rating, punctuality: rating },
      text: stringOf(review.text),
      status,
      isSample: false,
      createdAt: iso(review.createdAt),
    };
  });

  const viewerProfile = profileDocs.find((profile) => idOf(profile.userId) === idOf(viewer._id));
  return {
    viewer: mapViewer(viewer),
    settings: null,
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
}

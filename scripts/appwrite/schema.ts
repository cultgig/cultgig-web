export const DATABASE_ID = "cultgig";

export type AttributeType = "string" | "integer" | "float" | "boolean" | "enum";
export type IndexType = "key" | "unique" | "fulltext";

export interface AttributeSchema {
  key: string;
  type: AttributeType;
  required: boolean;
  size?: number;
  array?: boolean;
  elements?: readonly string[];
  min?: number;
  max?: number;
  description?: string;
}

export interface IndexSchema {
  key: string;
  type: IndexType;
  attributes: readonly string[];
}

export interface CollectionSchema {
  id: string;
  documentSecurity: true;
  collectionPermissions: readonly string[];
  defaultDocumentPermissions: readonly string[];
  attributes: readonly AttributeSchema[];
  indexes: readonly IndexSchema[];
  securityNote?: string;
}

const str = (
  key: string,
  size = 255,
  required = true,
  description?: string,
): AttributeSchema => ({ key, type: "string", size, required, description });

const strArray = (key: string, size = 255): AttributeSchema => ({
  key,
  type: "string",
  size,
  required: true,
  array: true,
});

const int = (key: string, required = true): AttributeSchema => ({
  key,
  type: "integer",
  required,
});

const float = (key: string, required = true): AttributeSchema => ({
  key,
  type: "float",
  required,
});

const bool = (key: string): AttributeSchema => ({
  key,
  type: "boolean",
  required: true,
});

const enm = (key: string, elements: readonly string[], required = true): AttributeSchema => ({
  key,
  type: "enum",
  required,
  elements,
});

const keyIndex = (key: string, ...attributes: string[]): IndexSchema => ({
  key,
  type: "key",
  attributes,
});

const uniqueIndex = (key: string, ...attributes: string[]): IndexSchema => ({
  key,
  type: "unique",
  attributes,
});

const fulltextIndex = (key: string, attribute: string): IndexSchema => ({
  key,
  type: "fulltext",
  attributes: [attribute],
});

const timestamps = [str("createdAt", 64), str("updatedAt", 64)] as const;

function collection(
  id: string,
  attributes: readonly AttributeSchema[],
  indexes: readonly IndexSchema[] = [],
  securityNote?: string,
): CollectionSchema {
  const keys = new Set(attributes.map(({ key }) => key));
  return {
    id,
    documentSecurity: true,
    collectionPermissions: [],
    defaultDocumentPermissions: [],
    attributes: [
      ...attributes,
      ...timestamps.filter(({ key }) => !keys.has(key)),
    ],
    indexes,
    ...(securityNote ? { securityNote } : {}),
  };
}

const categories = [
  "music-and-bands",
  "singers-and-vocalists",
  "djs-and-instrumentalists",
  "dance-and-choreography",
  "photography-and-videography",
  "mehendi-artists",
  "makeup-and-beauty",
  "saree-draping-and-styling",
  "painters-and-illustrators",
  "wall-art-and-murals",
  "models-and-fashion-talent",
  "tattoo-artists",
  "decorators-and-florists",
  "emcees-and-event-hosts",
  "other-creative-professionals",
] as const;

export const schema: readonly CollectionSchema[] = [
  collection("users", [
    str("email", 320),
    str("displayName", 128),
    str("phone", 32),
    str("city", 64),
    str("avatarUrl", 512),
    str("avatarPublicId", 256),
    strArray("roles", 32),
    enm("activeRole", ["artist", "client"]),
    enm("onboardingArtist", ["not_started", "draft", "complete"]),
    enm("onboardingClient", ["not_started", "draft", "complete"]),
    enm("status", ["active", "deactivated", "suspended"]),
    bool("emailVerified"),
    str("ageConfirmedAt", 64, false),
    str("termsAcceptedAt", 64, false),
    str("termsVersion", 64, false),
    str("artistAgreementAcceptedAt", 64, false),
    str("deactivationRequestedAt", 64, false),
  ], [
    uniqueIndex("email_unique", "email"),
  ]),
  collection("userSettings", [
    str("userId", 64),
    bool("notifEmail"),
    bool("notifMessages"),
    bool("notifProposals"),
    bool("notifBookings"),
    bool("notifMarketing"),
    enm("profileVisibility", ["public", "hidden"]),
    bool("showCityOnProfile"),
    strArray("blockedUserIds", 64),
  ]),
  collection("artistProfiles", [
    str("ownerUserId", 64),
    str("slug", 128),
    bool("isSample"),
    bool("published"),
    enm("status", ["draft", "published", "hidden", "suspended"]),
    str("displayName", 128),
    str("tagline", 160),
    enm("primaryCategory", categories),
    strArray("secondaryCategories", 64),
    str("city", 64),
    strArray("travelCities", 64),
    int("travelRadiusKm"),
    enm("workingMode", ["on_site", "remote", "both"]),
    enm("artistFormat", ["solo", "group"]),
    enm("pricingMode", ["starting_at", "range", "fixed_package", "quote_required"]),
    int("startingPriceInr", false),
    int("priceMaxInr", false),
    int("experienceYears"),
    strArray("languages", 64),
    str("bio", 4000),
    str("equipmentNotes", 1000),
    str("avatarUrl", 512),
    str("avatarPublicId", 256),
    str("avatarAlt", 512),
    str("coverUrl", 512),
    str("coverPublicId", 256),
    str("coverAlt", 512),
    str("quickAnswers", 4000, true, "JSON-encoded object."),
    str("searchText", 4000, true, "Lowercase denormalized name, tagline, category, city, and services."),
    int("completeness"),
    int("completedBookings"),
    int("cancellationCount"),
    float("ratingAverage"),
    int("ratingCount"),
    int("replyMinutesAvg", false),
  ], [
    uniqueIndex("slug_unique", "slug"),
    uniqueIndex("owner_unique", "ownerUserId"),
    keyIndex("status_category", "status", "primaryCategory"),
    keyIndex("city", "city"),
    keyIndex("rating_avg", "ratingAverage"),
    keyIndex("experience_years", "experienceYears"),
    keyIndex("starting_price", "startingPriceInr"),
    fulltextIndex("search_text_fulltext", "searchText"),
  ]),
  collection("servicePackages", [
    str("artistProfileId", 64),
    str("ownerUserId", 64),
    str("title", 128),
    str("description", 2000),
    enm("category", categories),
    enm("format", ["on_site", "remote", "both"]),
    enm("pricingMode", ["starting_at", "range", "fixed_package", "quote_required"]),
    str("duration", 128),
    strArray("inclusions", 512),
    strArray("exclusions", 512),
    int("priceInr", false),
    int("sortOrder"),
  ], [
    keyIndex("artist_profile", "artistProfileId"),
  ]),
  collection("portfolioItems", [
    str("artistProfileId", 64),
    str("ownerUserId", 64),
    enm("type", ["image", "audio", "video"]),
    str("title", 128),
    str("caption", 1000),
    str("mediaUrl", 1024),
    str("cloudinaryPublicId", 256, false),
    int("width", false),
    int("height", false),
    bool("featured"),
    bool("ownershipConfirmed"),
    int("sortOrder"),
  ], [
    keyIndex("artist_profile", "artistProfileId"),
  ]),
  collection("availabilityBlocks", [
    str("artistProfileId", 64),
    str("ownerUserId", 64),
    str("date", 10, true, "Calendar date in YYYY-MM-DD format."),
    str("reason", 512, false),
    enm("source", ["manual", "booking"]),
  ], [
    uniqueIndex("artist_date_unique", "artistProfileId", "date"),
  ]),
  collection("gigs", [
    bool("isSample"),
    str("clientId", 64),
    str("clientDisplayName", 128),
    enm("clientType", ["individual", "business", "planner"]),
    str("title", 256),
    enm("category", categories),
    str("eventType", 128),
    str("description", 4000),
    str("eventDate", 64),
    str("startTime", 64),
    str("endTime", 64),
    str("city", 64),
    str("venueArea", 128),
    enm("workingMode", ["on_site", "remote"]),
    int("artistsNeeded"),
    str("durationSummary", 256),
    str("requirements", 2000),
    str("deliverables", 2000),
    str("specialInstructions", 2000),
    str("references", 2000),
    str("equipmentAndSpaceNotes", 2000),
    enm("budgetMode", ["fixed", "range", "open_to_quotes"]),
    int("budgetMinInr", false),
    int("budgetMaxInr", false),
    bool("travelCovered"),
    str("applicationDeadline", 64),
    str("experiencePreference", 512),
    str("locationPreference", 512),
    enm("status", ["draft", "open", "paused", "filled", "closed"]),
    enm("reviewStatus", ["approved", "pending", "rejected"]),
  ], [
    keyIndex("status", "status"),
    keyIndex("category", "category"),
    keyIndex("city", "city"),
    keyIndex("event_date", "eventDate"),
    keyIndex("application_deadline", "applicationDeadline"),
    keyIndex("client", "clientId"),
    fulltextIndex("title_fulltext", "title"),
  ]),
  collection("applications", [
    str("gigId", 64),
    str("artistProfileId", 64),
    str("artistUserId", 64),
    str("message", 2000),
    int("quotedAmountPaise"),
    str("scopeSummary", 2000),
    strArray("portfolioItemIds", 64),
    bool("availabilityConfirmed"),
    int("travelCostPaise"),
    str("equipmentNotes", 1000),
    str("validUntil", 64),
    enm("status", ["submitted", "shortlisted", "in_negotiation", "accepted", "declined", "withdrawn"]),
    str("conversationId", 64, false),
  ], [
    keyIndex("gig", "gigId"),
    keyIndex("artist_user", "artistUserId"),
    uniqueIndex("gig_profile_unique", "gigId", "artistProfileId"),
  ]),
  collection("conversations", [
    bool("isSample"),
    str("subject", 256),
    str("clientUserId", 64),
    str("clientName", 128),
    str("artistUserId", 64),
    str("artistProfileId", 64),
    str("artistName", 128),
    str("artistSlug", 128),
    enm("category", categories),
    str("city", 64),
    str("gigId", 64, false),
    str("applicationId", 64, false),
    str("inquiry", 4000, false, "JSON-encoded InquiryDetails."),
    str("bookingId", 64, false),
    str("lastReadAt", 4000, true, "JSON-encoded map of participant user IDs to ISO timestamps."),
  ], [
    keyIndex("client_user", "clientUserId"),
    keyIndex("artist_user", "artistUserId"),
    uniqueIndex("thread_participants_unique", "gigId", "applicationId", "clientUserId", "artistUserId"),
  ]),
  collection("messages", [
    str("conversationId", 64),
    str("senderUserId", 64, false),
    enm("senderRole", ["artist", "client", "system"]),
    str("senderName", 128),
    str("body", 2000, true, "Only participant-visible text; masked originals belong in messageOriginals."),
    str("proposalId", 64, false),
    str("createdAt", 64),
  ], [
    keyIndex("conversation_created", "conversationId", "createdAt"),
  ]),
  collection("messageOriginals", [
    str("messageId", 64),
    str("conversationId", 64),
    str("senderUserId", 64),
    str("originalBody", 2000),
    int("maskedCount"),
  ], [
    uniqueIndex("message_unique", "messageId"),
  ], "Server-only. Never grant participants document read permissions."),
  collection("proposals", [
    str("conversationId", 64),
    int("version"),
    str("proposedByUserId", 64),
    enm("proposedByRole", ["artist", "client"]),
    str("proposedByName", 128),
    int("amountPaise"),
    enm("currency", ["INR"]),
    str("eventDate", 64),
    str("duration", 256),
    str("deliverables", 2000),
    strArray("inclusions", 512),
    strArray("exclusions", 512),
    str("travelNotes", 1000),
    str("cancellationTerms", 2000),
    str("validUntil", 64),
    enm("status", ["pending", "accepted", "rejected", "withdrawn", "superseded", "expired"]),
    str("respondsToProposalId", 64, false),
    str("createdAt", 64),
    str("respondedAt", 64, false),
  ], [
    uniqueIndex("conversation_version_unique", "conversationId", "version"),
  ]),
  collection("bookings", [
    bool("isSample"),
    str("conversationId", 64),
    str("gigId", 64, false),
    str("title", 256),
    str("clientUserId", 64),
    str("clientName", 128),
    str("artistUserId", 64),
    str("artistProfileId", 64),
    str("artistName", 128),
    str("artistSlug", 128),
    str("acceptedProposalId", 64),
    int("acceptedProposalVersion"),
    int("grossAmountPaise"),
    int("platformFeePaise"),
    int("artistSharePaise"),
    enm("currency", ["INR"]),
    str("eventDate", 64),
    str("city", 64),
    str("duration", 256),
    str("deliverables", 2000),
    strArray("inclusions", 512),
    strArray("exclusions", 512),
    str("cancellationTerms", 2000),
    enm("status", [
      "inquiry",
      "proposal_received",
      "negotiating",
      "offer_accepted",
      "awaiting_payment",
      "confirmed",
      "in_progress",
      "completion_pending",
      "completed",
      "cancelled",
      "disputed",
    ]),
    enm("paymentStatus", [
      "provider_unavailable",
      "not_collected_demo",
      "pending",
      "paid",
      "failed",
      "refund_pending",
      "refunded",
    ]),
    str("cancellationReason", 2000, false),
    str("timeline", 16384, true, "JSON-encoded booking timeline."),
    str("providerOrderId", 128, false),
    str("providerPaymentId", 128, false),
    int("clientFeePaise"),
    int("artistCommissionPaise"),
    str("expiresAt", 64, false),
    str("autoCompleteAt", 64, false),
    str("deliveredAt", 64, false),
    str("startedAt", 64, false),
    str("cancelledByRole", 32, false),
    int("refundPaise"),
  ], [
    keyIndex("client_user", "clientUserId"),
    keyIndex("artist_user", "artistUserId"),
    keyIndex("status", "status"),
    keyIndex("event_date", "eventDate"),
    uniqueIndex("order_unique", "providerOrderId"),
  ]),
  collection("paymentRecords", [
    str("bookingId", 64),
    str("clientUserId", 64),
    str("artistUserId", 64),
    str("providerOrderId", 128),
    str("providerPaymentId", 128, false),
    int("amountPaise"),
    enm("currency", ["INR"]),
    enm("status", ["provider_unavailable", "not_collected_demo", "pending", "paid", "failed", "refund_pending", "refunded"]),
    str("rawEventId", 128, false),
    str("createdAt", 64),
  ]),
  collection("payoutAccounts", [
    str("artistUserId", 64),
    str("providerAccountId", 128, false),
    enm("status", ["not_started", "details_needed", "in_review", "active", "rejected"]),
    str("bankLast4", 4, false),
    str("legalName", 256, false),
    str("failureReason", 1000, false),
  ], [
    uniqueIndex("artist_user_unique", "artistUserId"),
  ]),
  collection("payoutRecords", [
    str("bookingId", 64),
    str("artistUserId", 64),
    int("amountPaise"),
    str("providerTransferId", 128, false),
    enm("status", ["held", "released", "failed", "reversed"]),
    str("releasedAt", 64, false),
  ]),
  collection("notifications", [
    str("userId", 64),
    enm("kind", [
      "message",
      "application",
      "shortlist",
      "proposal",
      "counter_offer",
      "offer_accepted",
      "offer_rejected",
      "booking",
      "payment",
      "reminder",
      "review",
      "system",
    ]),
    str("title", 256),
    str("detail", 1000),
    str("path", 512),
    bool("read"),
    str("createdAt", 64),
  ], [
    keyIndex("user_created", "userId", "createdAt"),
  ]),
  collection("reviews", [
    str("bookingId", 64),
    str("reviewerUserId", 64),
    str("reviewerName", 128),
    str("artistProfileId", 64),
    int("ratingOverall"),
    int("ratingProfessionalism"),
    int("ratingCommunication"),
    int("ratingQuality"),
    int("ratingPunctuality"),
    str("text", 2000),
    enm("status", ["published", "reported", "removed"]),
    bool("isSample"),
    str("artistReply", 2000, false),
    str("artistRepliedAt", 64, false),
    str("createdAt", 64),
  ], [
    keyIndex("artist_profile", "artistProfileId"),
    uniqueIndex("booking_unique", "bookingId"),
  ]),
  collection("reports", [
    str("reporterUserId", 64, false),
    enm("targetType", ["user", "artist_profile", "gig", "review", "booking"]),
    str("targetId", 64),
    str("reason", 256),
    str("details", 2000),
    enm("status", ["open", "reviewing", "closed"]),
  ]),
  collection("supportTickets", [
    str("userId", 64, false),
    enm("issueType", [
      "booking_issue",
      "cancellation_refund",
      "artist_safety",
      "account_help",
      "partnership",
      "dispute",
    ]),
    str("bookingReference", 128),
    str("name", 128),
    str("email", 320),
    str("message", 4000),
    enm("status", ["recorded_demo", "submitted"]),
  ]),
  collection("savedGigs", [
    str("artistUserId", 64),
    str("gigId", 64),
  ], [
    uniqueIndex("artist_gig_unique", "artistUserId", "gigId"),
  ]),
  collection("webhookEvents", [
    str("eventKey", 256),
    str("type", 128),
    str("receivedAt", 64),
  ], [
    uniqueIndex("event_key_unique", "eventKey"),
  ]),
  collection("auditEvents", [
    str("actorUserId", 64, false),
    str("action", 128),
    str("entityType", 128),
    str("entityId", 128),
    str("meta", 4000, true, "JSON-encoded audit metadata."),
    str("createdAt", 64),
  ]),
  collection("rateLimits", [
    str("key", 256),
    int("count"),
    str("windowStart", 64),
  ], [
    uniqueIndex("key_unique", "key"),
  ]),
];

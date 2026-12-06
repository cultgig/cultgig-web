/**
 * Cultgig domain model.
 *
 * Money: every amount that participates in a transaction (proposals, bookings,
 * payments) is stored as integer paise (`*Paise`). Display-only listing prices
 * (`startingPriceInr`, budgets) are whole rupees and are never charged directly.
 * IDs are opaque strings. Timestamps are ISO-8601 strings. Dates are YYYY-MM-DD.
 */

export type CategorySlug =
  | "music-and-bands"
  | "singers-and-vocalists"
  | "djs-and-instrumentalists"
  | "dance-and-choreography"
  | "photography-and-videography"
  | "mehendi-artists"
  | "makeup-and-beauty"
  | "saree-draping-and-styling"
  | "painters-and-illustrators"
  | "wall-art-and-murals"
  | "models-and-fashion-talent"
  | "tattoo-artists"
  | "decorators-and-florists"
  | "emcees-and-event-hosts"
  | "other-creative-professionals";

export type PricingMode = "starting_at" | "range" | "fixed_package" | "quote_required";
export type WorkingMode = "on_site" | "remote" | "both";
export type ArtistFormat = "solo" | "group";
export type MarketplaceRole = "artist" | "client";

/* ------------------------------------------------------------------ */
/* Accounts                                                            */
/* ------------------------------------------------------------------ */

export type OnboardingState = "not_started" | "draft" | "complete";
export type ClientAccountType = "individual" | "business" | "planner";

export interface UserAccount {
  id: string;
  email: string;
  displayName: string;
  phone: string;
  contactPhone?: string;
  city: string;
  avatarUrl: string;
  emailVerified: boolean;
  /** Roles this account has enabled. One account can hold both. */
  roles: MarketplaceRole[];
  activeRole: MarketplaceRole;
  onboarding: Record<MarketplaceRole, OnboardingState>;
  legalConsents?: {
    termsVersion: string;
    privacyVersion: string;
    artistAgreementVersion: string;
    clientAgreementVersion: string;
    adultConfirmed: boolean;
  };
  authProvider: "demo" | "clerk";
  /** Demo records are illustrative fixtures and never real users. */
  isSample: boolean;
  createdAt: string;
}

export interface NotificationPreferences {
  email: boolean;
  messages: boolean;
  proposals: boolean;
  bookings: boolean;
  marketing: boolean;
  eventReminders: boolean;
}

export interface UserSettings {
  userId: string;
  notifications: { emailCritical: boolean; inApp: boolean; eventReminderEmail: boolean };
  /** Opt-in. Off until the person turns it on. */
  marketingEmails: boolean;
  /** Clients only: where and what Explore opens on. Null for accounts without the client role. */
  discovery: { city: string; categories: string[] } | null;
}

/** What `updateSettings` accepts. Anything else, such as roles or status, is refused. */
export interface SettingsPatch {
  notifications?: Partial<UserSettings["notifications"]>;
  marketingEmails?: boolean;
  discovery?: { city: string; cityOther?: string; state?: string; categories: string[] };
}

/* ------------------------------------------------------------------ */
/* Artist side                                                         */
/* ------------------------------------------------------------------ */

export interface ServicePackage {
  id: string;
  title: string;
  description: string;
  category: CategorySlug;
  format: WorkingMode;
  pricingMode: PricingMode;
  duration: string;
  inclusions: string[];
  exclusions: string[];
  /** Whole rupees for display; null when quotation-based. */
  priceInr: number | null;
  basePricePaise?: number;
  unit?: "per_event" | "per_hour" | "per_day" | "per_piece";
  minHours?: number;
  durationMinutes?: number;
  addOns?: { title: string; pricePaise: number }[];
  travelFeePaise?: number;
  isActive?: boolean;
}

export type PortfolioMediaType = "image" | "audio" | "video";
export type PortfolioKind = PortfolioMediaType | "link";

export interface PortfolioItem {
  id: string;
  type: PortfolioKind;
  title: string;
  caption: string;
  mediaUrl: string;
  videoId?: string;
  publicId?: string;
  posterUrl?: string;
  durationSec?: number;
  bytes?: number;
  featured: boolean;
  ownershipConfirmed: boolean;
}

export interface ArtistProfile {
  id: string;
  /** Account that owns and may edit this profile. */
  ownerUserId?: string;
  /** Present on the isolated public-profile response; does not expose the owner's ID. */
  viewerIsOwner?: boolean;
  slug: string;
  isSample: boolean;
  published: boolean;
  displayName: string;
  tagline: string;
  primaryCategory: CategorySlug;
  secondaryCategories: CategorySlug[];
  /** Public display-only chips derived from allowed onboarding answers. */
  specialties?: string[];
  /** Public display-only chips derived only from A3 event specialties. */
  eventSpecialtyChips?: string[];
  /** Present only on the owner's snapshot; never included in public profile projections. */
  typicalPriceBand?: string;
  replySpeed?: "within_1_hour" | "same_day" | "next_day";
  responseStats?: { medianReplyMinutes: number | null; recentReplyMinutes: number[] };
  city: string;
  state?: string;
  socials?: { instagram: string; youtube: string; website: string };
  travelCities: string[];
  travelRadiusKm: number;
  workingMode: WorkingMode;
  artistFormat: ArtistFormat;
  pricingMode: PricingMode;
  startingPriceInr: number | null;
  priceMaxInr: number | null;
  experienceYears: number;
  languages: string[];
  bio: string;
  equipmentNotes: string;
  /** Dates (YYYY-MM-DD) the artist has marked unavailable. Everything else is open. */
  unavailableDates: string[];
  avatarUrl: string;
  avatarAlt: string;
  coverUrl: string;
  coverAlt: string;
  portfolio: PortfolioItem[];
  packages: ServicePackage[];
  /** Private owner-only summary computed from the same server publish gate. */
  publishGate?: import("../domain/canPublish").PublishGateResult;
  tattooHygieneConfirmedAt?: string | null;
  slugChangedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Back-compat alias used by older public pages. */
export type SampleArtist = ArtistProfile;

export interface ClientProfile {
  userId: string;
  accountType: ClientAccountType;
  organisationName: string;
  organisationRole: string;
  website: string;
  hiringInterests: CategorySlug[];
  typicalEventTypes: string[];
  typicalBudgetInr: number | null;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Gigs and applications                                               */
/* ------------------------------------------------------------------ */

export type GigBudgetMode = "fixed" | "range" | "open_to_quotes";
export type GigStatus = "draft" | "open" | "paused" | "filled" | "closed";

export interface EventGig {
  id: string;
  isSample: boolean;
  clientId: string;
  clientDisplayName: string;
  clientType: ClientAccountType;
  title: string;
  category: CategorySlug;
  secondaryCategories?: CategorySlug[];
  eventType: string;
  description: string;
  eventDate: string;
  startTime: string;
  endTime: string;
  city: string;
  venueType?: "indoor" | "outdoor" | "both" | "online";
  headcount?: number;
  urgent?: boolean;
  venueArea: string;
  workingMode: "on_site" | "remote";
  artistsNeeded: number;
  durationSummary: string;
  requirements: string;
  deliverables: string;
  specialInstructions: string;
  references: string;
  equipmentAndSpaceNotes: string;
  budgetMode: GigBudgetMode;
  budgetMinInr: number | null;
  budgetMaxInr: number | null;
  travelCovered: boolean;
  applicationDeadline: string;
  experiencePreference: string;
  locationPreference: string;
  status: GigStatus;
  createdAt: string;
  updatedAt: string;
}

export type ApplicationStatus =
  | "submitted"
  | "shortlisted"
  | "in_negotiation"
  | "accepted"
  | "declined"
  | "withdrawn";

export interface GigApplication {
  id: string;
  gigId: string;
  artistProfileId: string;
  artistUserId: string;
  message: string;
  quotedAmountPaise: number;
  scopeSummary: string;
  portfolioItemIds: string[];
  availabilityConfirmed: boolean;
  travelCostPaise: number;
  equipmentNotes: string;
  validUntil: string;
  status: ApplicationStatus;
  conversationId: string | null;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Conversations and proposals                                         */
/* ------------------------------------------------------------------ */

export interface InquiryDetails {
  eventTitle: string;
  eventType: string;
  eventDate: string;
  eventTime: string;
  city: string;
  venue: string;
  duration: string;
  requirements: string;
  estimatedBudgetInr: number | null;
  /** The low end of a budget range; the high end is `estimatedBudgetInr`. */
  budgetMinInr?: number | null;
}

export type ProposalStatus = "pending" | "accepted" | "rejected" | "withdrawn" | "superseded" | "expired";

export interface ProposalVersion {
  id: string;
  conversationId: string;
  version: number;
  proposedByUserId: string;
  proposedByRole: MarketplaceRole;
  proposedByName: string;
  amountPaise: number;
  currency: "INR";
  eventDate: string;
  duration: string;
  deliverables: string;
  inclusions: string[];
  exclusions: string[];
  travelNotes: string;
  cancellationTerms: string;
  validUntil: string;
  status: ProposalStatus;
  /** Proposal this version answered (counter-offers). */
  respondsToProposalId: string | null;
  createdAt: string;
  respondedAt: string | null;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderUserId: string | null; // null for system messages
  senderRole: MarketplaceRole | "system";
  senderName: string;
  body: string;
  flags?: { masked: boolean; reason: string[] };
  kind?: "user" | "system";
  attachments?: { publicId: string; url: string; kind: "image" }[];
  proposalId: string | null;
  createdAt: string;
}

export interface ConversationThread {
  id: string;
  isSample: boolean;
  subject: string;
  clientUserId: string;
  clientName: string;
  artistUserId: string;
  artistProfileId: string;
  artistName: string;
  artistSlug: string;
  category: CategorySlug;
  city: string;
  gigId: string | null;
  applicationId: string | null;
  inquiry: InquiryDetails | null;
  inquiryStatus?: "open" | "declined" | "expired" | "offer_sent";
  contactsUnlocked?: boolean;
  otherContactPhone?: string;
  bookingId: string | null;
  messages: ChatMessage[];
  proposals: ProposalVersion[];
  unreadCountByUser?: Record<string, number>;
  /** Last time each participant opened the thread (userId → ISO). */
  lastReadAt: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Bookings and payments                                               */
/* ------------------------------------------------------------------ */

export type BookingLifecycleStatus =
  | "inquiry"
  | "proposal_received"
  | "negotiating"
  | "offer_accepted"
  | "awaiting_payment"
  | "confirmed"
  | "in_progress"
  | "completion_pending"
  | "completed"
  | "cancelled"
  | "disputed";

export type PaymentStatus =
  /** No payment provider is configured — checkout is unavailable. */
  | "provider_unavailable"
  /** Demo mode only: booking confirmed without collecting any money. */
  | "not_collected_demo"
  | "pending"
  | "paid"
  | "failed"
  | "refund_pending"
  | "refunded";

export interface BookingTimelineEvent {
  id: string;
  status: BookingLifecycleStatus;
  actorUserId: string | null;
  actorName: string;
  note: string;
  createdAt: string;
}

export interface BookingRecord {
  id: string;
  isSample: boolean;
  conversationId: string;
  gigId: string | null;
  title: string;
  clientUserId: string;
  clientName: string;
  artistUserId: string;
  artistProfileId: string;
  artistName: string;
  artistSlug: string;
  acceptedProposalId: string;
  acceptedProposalVersion: number;
  grossAmountPaise: number;
  platformFeePaise: number;
  artistSharePaise: number;
  currency: "INR";
  eventDate: string;
  city: string;
  duration: string;
  deliverables: string;
  inclusions: string[];
  exclusions: string[];
  cancellationTerms: string;
  status: BookingLifecycleStatus;
  paymentStatus: PaymentStatus;
  /** When the payment provider confirmed the money; null until it has. */
  paidAt?: string | null;
  cancellationReason: string | null;
  timeline: BookingTimelineEvent[];
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* Supporting records                                                  */
/* ------------------------------------------------------------------ */

export type NotificationKind =
  | "message"
  | "application"
  | "shortlist"
  | "proposal"
  | "counter_offer"
  | "offer_accepted"
  | "offer_rejected"
  | "booking"
  | "payment"
  | "reminder"
  | "review"
  | "system";

export type NotificationMilestone = "booking_confirmed" | "payout_received" | "review_received";

export interface MarketplaceNotification {
  /** Set for artist funnel moments that happen away from this browser. */
  milestone?: NotificationMilestone;
  id: string;
  userId: string;
  kind: NotificationKind;
  title: string;
  detail: string;
  path: string;
  read: boolean;
  createdAt: string;
}

export interface ReviewRatings {
  overall: number;
  professionalism: number;
  communication: number;
  quality: number;
  punctuality: number;
}

export interface Review {
  id: string;
  bookingId: string;
  reviewerUserId: string;
  reviewerName: string;
  artistProfileId: string;
  ratings: ReviewRatings;
  text: string;
  status: "published" | "reported" | "removed";
  reply?: string;
  repliedAt?: string;
  isSample: boolean;
  createdAt: string;
}

export type ReportTargetType = "user" | "profile" | "gig" | "message" | "review" | "booking";

export interface SafetyReport {
  id: string;
  reporterUserId: string | null;
  /** Booking problems are filed from the booking page, not the report dialog. */
  targetType: ReportTargetType;
  targetId: string;
  reason: string;
  details: string;
  status: "open" | "reviewing" | "closed";
  createdAt: string;
}

export const SUPPORT_CATEGORIES = ["payment", "booking", "artist_issue", "account", "bug", "other"] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export interface SupportTicket {
  id: string;
  subject: string;
  category: SupportCategory;
  status: "open" | "in_progress" | "resolved";
  /** True when contact details in the text were hidden, as they are in chat before a booking. */
  masked: boolean;
  createdAt: string;
}

export interface SupportTicketInput {
  subject: string;
  category: SupportCategory;
  message: string;
  bookingId?: string;
}

export interface AuditEvent {
  id: string;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  detail: string;
  createdAt: string;
}

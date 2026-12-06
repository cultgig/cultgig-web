import type { ChecklistItem, NextAction } from "../../domain/dashboard";
import type { AdminApi } from "./adminTypes";
import type { ClientInquiry } from "../../domain/inquiries";
import type { Page as ProfilePage, PortfolioCursor, PublicArtistProfileDto, PublicPortfolioItem, PublicReview, SavedArtistsPage } from "../../domain/publicProfile";
import type { SearchArtistsInput, SearchArtistsResult, SearchFacets } from "../../domain/artistSearch";
import type { ArtistCardDto } from "../../domain/artistSearch";
import type { ApplicationDeclineReason } from "../../domain/gigs";
import type { GigPostingPatch } from "../../domain/gigPosting";
import type { EarningsGroup, EarningsSummary, LinkedAccountStatus, PayoutMethodInput, PayoutMode, PayoutStatus } from "../../domain/payouts";
import type { ProposalDraft, ProposalResponse } from "../../domain/proposals";
import type { BookingActionFlags } from "../../domain/bookings";
import type { ClientNextAction } from "../../domain/clientDashboard";
import type { GigDraftInput } from "../../domain/gigs";
import type { MediaPurpose } from "../../domain/mediaLimits";
import type {
  ApplicationStatus,
  ArtistProfile,
  BookingLifecycleStatus,
  BookingRecord,
  BookingTimelineEvent,
  ChatMessage,
  ClientProfile,
  ConversationThread,
  EventGig,
  GigApplication,
  GigStatus,
  InquiryDetails,
  MarketplaceNotification,
  MarketplaceRole,
  OnboardingState,
  PaymentStatus,
  PortfolioItem,
  PortfolioMediaType,
  CategorySlug,
  ReportTargetType,
  Review,
  ServicePackage,
  SettingsPatch,
  SupportTicket,
  SupportTicketInput,
  UserAccount,
  UserSettings,
} from "../../types/marketplace";

/**
 * Everything the signed-in viewer is allowed to see, computed by the backend.
 * The backend enforces visibility: a viewer only ever receives their own conversations, bookings,
 * applications and notifications, plus public marketplace data. The UI never filters for security.
 */
export interface MarketplaceSnapshot {
  viewer: UserAccount | null;
  settings: UserSettings | null;
  notificationPrefs: { eventReminderEmail: boolean } | null;
  unreadNotificationCount: number;
  /** Published public artist profiles (plus the viewer's own profile even if unpublished). */
  artists: ArtistProfile[];
  myArtistProfile: ArtistProfile | null;
  myClientProfile: ClientProfile | null;
  /** Open public gigs, plus every gig the viewer owns regardless of status. */
  gigs: EventGig[];
  /** Applications the viewer submitted, plus applications to gigs the viewer owns. */
  applications: GigApplication[];
  conversations: ConversationThread[];
  bookings: BookingRecord[];
  notifications: MarketplaceNotification[];
  savedArtistIds: string[];
  reviews: Review[];
  supportTickets: SupportTicket[];
}

export interface ChatConversationListItem {
  id: string;
  context: { type: "gig" | "inquiry" | "booking"; refId: string };
  subject: string;
  lastMessagePreview: string;
  lastMessageAt: string | null;
  unreadCount: number;
  otherParticipant: { id: string; name: string; avatarUrl: string };
  contactsUnlocked: boolean;
  otherContactPhone?: string;
}

export interface ChatMessagePage {
  items: ChatMessage[];
  nextCursor: string | null;
}

/** The signed-in account's roles and onboarding progress, as the server records them. */
export interface SessionProfile {
  roles: MarketplaceRole[];
  onboarding: Record<MarketplaceRole, OnboardingState>;
}

export interface SignUpInput {
  email: string;
  password: string;
  displayName: string;
  role: MarketplaceRole;
}

export interface AuthResult {
  user: UserAccount;
  /** Demo mode only: the verification code is displayed on screen instead of being emailed. */
  demoVerificationCode?: string;
}

export interface AuthApi {
  readonly provider: "demo" | "clerk";
  getSessionUser(): Promise<UserAccount | null>;
  signUp(input: SignUpInput): Promise<AuthResult>;
  signIn(email: string, password: string): Promise<UserAccount>;
  signInWithGoogle(): Promise<void>;
  completeOAuth(): Promise<UserAccount>;
  signOut(): Promise<void>;
  requestEmailVerification(): Promise<{ demoCode?: string }>;
  confirmEmailVerification(params: { code?: string; userId?: string; secret?: string }): Promise<UserAccount>;
  requestPasswordReset(email: string): Promise<{ demoCode?: string }>;
  resetPassword(params: { email?: string; code?: string; userId?: string; secret?: string; password: string }): Promise<void>;
  /** Demo mode only. */
  signInAsDemoUser?(userId: string): Promise<UserAccount>;
}

export interface ArtistOnboardingInput {
  personal: { displayName: string; phone: string; city: string; avatarUrl: string };
  identity: Pick<ArtistProfile, "displayName" | "primaryCategory" | "secondaryCategories" | "artistFormat" | "experienceYears" | "languages" | "bio" | "tagline">;
  services: ServicePackage[];
  portfolio: PortfolioItem[];
  availability: Pick<ArtistProfile, "unavailableDates" | "travelRadiusKm" | "travelCities" | "workingMode" | "equipmentNotes">;
}

/** One server-owned step. `complete: true` with no step only runs the completion gate. */
export interface ClientOnboardingInput {
  step?: number;
  data?: Record<string, unknown>;
}

export interface ClientOnboardingProgress {
  step: number;
  totalSteps: number;
  completedSteps: number[];
  missing: { item: string; label: string }[];
  completed: boolean;
  answers: {
    displayName: string;
    clientType: string | null;
    organisationName: string;
    /** A bundled city, or "Other". */
    cityChoice: string;
    city: string;
    state: string;
    quickAnswers: Record<string, string | string[]>;
    categories: string[];
    budgetBand: string | null;
    firstEventDate: string;
    termsAccepted: boolean;
  };
  prefill: { city: string; categories: string[]; eventTypes: string[]; budgetBand: string | null };
}

export interface OnboardingImage {
  publicId: string;
  url: string;
  bytes?: number;
}

export interface OnboardingService {
  id?: string;
  _id?: string;
  title: string;
  category: string;
  description: string;
  basePricePaise: number;
  unit: "per_event" | "per_hour" | "per_day" | "per_piece";
  minHours?: number;
  durationMinutes?: number;
  inclusions: string[];
  addOns: { title: string; pricePaise: number }[];
  travelFeePaise: number;
  isActive?: boolean;
}

export interface OnboardingProgress {
  step: number;
  completedSteps: number[];
  profile: {
    displayName: string;
    primaryCategory: string;
    city: string;
    state: string;
    quickAnswers: Record<string, unknown>;
    avatar: OnboardingImage;
    cover: OnboardingImage;
    tagline: string;
    bio: string;
    languages: string[];
    experienceYears: number;
    socials: { instagram: string; youtube: string; website: string };
  };
  services: OnboardingService[];
  availability: {
    weekly: { day: number; available: boolean }[];
    leadTimeDays: number;
    maxBookingsPerDay: number;
  };
  consents: {
    termsAccepted: boolean;
    privacyAccepted: boolean;
    artistAgreementAccepted: boolean;
    adultConfirmed: boolean;
  };
  completedAt: string | null;
  missing: { item: string; screen: string }[];
}

export interface OnboardingCompletion {
  completed: true;
  published: boolean;
  missing: { item: string; screen: string }[];
}

export interface UploadedMedia {
  publicId: string;
  url: string;
  posterUrl?: string;
  durationSec?: number;
  bytes: number;
}

export type ArtistProfilePatch = Partial<Pick<
  ArtistProfile,
  | "displayName"
  | "tagline"
  | "primaryCategory"
  | "secondaryCategories"
  | "city"
  | "state"
  | "travelCities"
  | "travelRadiusKm"
  | "workingMode"
  | "artistFormat"
  | "experienceYears"
  | "languages"
  | "bio"
  | "equipmentNotes"
  | "avatarUrl"
  | "coverUrl"
  | "socials"
>> & {
  slug?: string;
  tattooHygieneConfirmed?: true;
};

export interface SlugAvailability {
  slug: string;
  available: boolean;
  suggestions: string[];
  current?: boolean;
}

export interface PublicArtistReview {
  id: string;
  reviewerName: string;
  rating: number;
  text: string;
  /** The artist's public reply, empty if there isn't one. */
  reply: string;
  createdAt: string;
}

export interface ReviewCursor {
  createdAt: string;
  id: string;
}

/** A review as the reviewed artist sees it. */
export interface MyReview extends PublicArtistReview {
  repliedAt: string | null;
  /** Waiting for staff; still public. */
  reported: boolean;
}

export interface ArtistReviewsPage {
  ratingAvg: number;
  ratingCount: number;
  items: MyReview[];
  nextCursor: ReviewCursor | null;
}

export interface ClientReview {
  id: string;
  bookingId: string;
  artistName: string;
  artistSlug: string;
  rating: number;
  text: string;
  reply: string;
  repliedAt: string | null;
  createdAt: string;
}

export interface ClientReviewPage {
  items: ClientReview[];
  nextCursor: ReviewCursor | null;
}

export type PublicArtistProfile = Omit<
  ArtistProfile,
  | "ownerUserId"
  | "isSample"
  | "published"
  | "typicalPriceBand"
  | "replySpeed"
  | "responseStats"
  | "publishGate"
  | "tattooHygieneConfirmedAt"
  | "slugChangedAt"
  | "createdAt"
  | "updatedAt"
> & {
  viewerIsOwner: boolean;
  ratingAvg: number;
  ratingCount: number;
  responseSpeedLabel: string;
  availableDates: string[];
};

export interface PublicArtistResult {
  artist: PublicArtistProfile;
  reviews: PublicArtistReview[];
  nextCursor: { createdAt: string; id: string } | null;
}

export type AddPortfolioItemInput =
  | {
      kind: PortfolioMediaType;
      publicId: string;
      title: string;
      caption: string;
      ownershipConfirmed: true;
    }
  | {
      kind: "link";
      url: string;
      title: string;
      caption: string;
      ownershipConfirmed: true;
    };

export interface PortfolioItemPatch {
  title?: string;
  caption?: string;
}

export type ServiceUnit = "per_event" | "per_hour" | "per_day" | "per_piece";

export interface ManagedService {
  id: string;
  title: string;
  description: string;
  category: CategorySlug;
  basePricePaise: number;
  unit: ServiceUnit;
  minHours?: number;
  durationMinutes?: number;
  inclusions: string[];
  addOns: { title: string; pricePaise: number }[];
  travelFeePaise: number;
  isActive: boolean;
}

export interface ServiceInput {
  title: string;
  description: string;
  category: CategorySlug;
  basePricePaise: number;
  unit: ServiceUnit;
  minHours?: number;
  durationMinutes?: number;
  inclusions: string[];
  addOns: { title: string; pricePaise: number }[];
  travelFeePaise: number;
}

export interface ArtistAvailabilityRules {
  weekly: { day: number; available: boolean }[];
  leadTimeDays: number;
  maxBookingsPerDay: number;
}

export interface ArtistAvailabilityDate {
  date: string;
  available: boolean;
  reason?: "past" | "lead_time" | "weekday_off" | "blocked" | "fully_booked";
}

export interface ArtistAvailability {
  rules: ArtistAvailabilityRules;
  dates: ArtistAvailabilityDate[];
  blockedDates: { date: string; reason: "manual" | "booking" | "hold"; note?: string }[];
  bookings: { id: string; date: string; title: string; status: BookingLifecycleStatus }[];
}

export interface PublicAvailability {
  dates: { date: string; available: boolean }[];
}

export interface MediaApi {
  upload(
    file: File,
    purpose: MediaPurpose,
    onProgress?: (progress: number) => void,
    options?: { signal?: AbortSignal; contextId?: string },
  ): Promise<UploadedMedia>;
}

export interface ApplicationInput {
  gigId: string;
  coverNote: string;
  quotePaise: number;
  serviceId?: string;
}

export interface MyApplication {
  id: string;
  gigId: string;
  /** Null when the client has removed the gig. */
  gig: { title: string; eventDate: string; city: string; clientDisplayName: string } | null;
  coverNote: string;
  quotePaise: number;
  status: ApplicationStatus;
  conversationId: string | null;
  canWithdraw: boolean;
  createdAt: string;
  lastActivityAt: string;
}

export interface ApplicationPage {
  items: MyApplication[];
  nextCursor: string | null;
  /** Totals per status across all pages. */
  counts: Record<ApplicationStatus, number>;
}

export interface ClientGigCounts {
  draft: number;
  open: number;
  paused: number;
  filled: number;
  closed: number;
}

export interface ClientGigListItem {
  gig: EventGig;
  applicationCount: number;
  newApplicationCount: number;
  shortlistedCount: number;
}

export interface ClientGigPage {
  items: ClientGigListItem[];
  counts: ClientGigCounts;
  nextCursor: string | null;
}

export interface ClientGigDetail {
  gig: EventGig;
  applicantSummary: {
    total: number;
    byStatus: Record<ApplicationStatus, number>;
  };
}

export type GigApplicantSort = "best_match" | "lowest_quote" | "highest_rating" | "newest";
export interface GigApplicant {
  applicationId: string;
  status: ApplicationStatus;
  quotePaise: number;
  coverNote: string;
  submittedAt: string;
  artist: ArtistCardDto;
  portfolioPreview: { publicId: string; title: string } | null;
  matchReasons: string[];
}

export interface GigApplicantPage {
  items: GigApplicant[];
  nextCursor: string | null;
}

export interface ArtistInquiry {
  id: string;
  conversationId: string;
  clientDisplayName: string;
  eventTitle: string;
  eventType: string;
  eventDate: string;
  eventTime: string;
  city: string;
  venue: string;
  duration: string;
  requirements: string;
  budgetPaise: number | null;
  message: string;
  createdAt: string;
  expiresAt: string;
}

export type InquiryResponseInput =
  | { inquiryId: string; kind: "send_offer"; amountPaise: number; message: string; validityHours?: 24 | 48 | 72 }
  | { inquiryId: string; kind: "ask_question"; message: string }
  | { inquiryId: string; kind: "decline"; message: string; declineReason: import("../../domain/inquiries").InquiryDeclineReason };

export interface InquiryResponseResult {
  kind: InquiryResponseInput["kind"];
  conversationId: string;
  bookingId?: string;
}

export interface BookingListFilters {
  status?: BookingLifecycleStatus | BookingLifecycleStatus[];
  /** Limit to bookings where the viewer is the artist, or the client. */
  role?: MarketplaceRole;
  /** `YYYY-MM`, for the calendar view. */
  month?: string;
  cursor?: string;
}

export interface BookingListItem {
  id: string;
  isSample: boolean;
  title: string;
  status: BookingLifecycleStatus;
  paymentStatus: PaymentStatus;
  viewerRole: MarketplaceRole;
  otherPartyName: string;
  eventDate: string;
  /** `HH:mm` in IST; empty when unknown. */
  eventTime: string;
  city: string;
  /** What the viewer pays (client) or receives (artist). */
  amountPaise: number;
  paymentDueAt: string | null;
  completionDueAt: string | null;
}

export interface BookingPage {
  items: BookingListItem[];
  nextCursor: string | null;
  /** Totals per status for the chosen role, across all pages. */
  counts: Partial<Record<BookingLifecycleStatus, number>>;
}

export interface BookingDetails extends BookingListItem {
  conversationId: string | null;
  artistSlug: string;
  money: { agreedPaise: number; feePaise: number; netPaise: number };
  offerVersion: number | null;
  duration: string;
  deliverables: string;
  inclusions: string[];
  exclusions: string[];
  cancellationTerms: string;
  cancellationReason: string | null;
  timeline: BookingTimelineEvent[];
  /** The other participant's details. Null until the booking is confirmed and contacts are unlocked. */
  contact: { email: string; phone: string | null } | null;
  /** The viewer has an open problem report on this booking. */
  problemReported: boolean;
  actions: BookingActionFlags;
}

export type GigSort = "best_match" | "newest" | "closing_soon" | "highest_budget";

export interface OpenGigFilters {
  q?: string;
  category?: CategorySlug;
  city?: string;
  from?: string;
  to?: string;
  minimumBudgetPaise?: number;
  sort?: GigSort;
  includeApplied?: boolean;
  cursor?: string;
}

export interface ArtistGig extends Omit<EventGig, "clientId" | "clientType"> {
  clientGigCount: number;
  matchScore: number;
  matchReasons: string[];
  saved: boolean;
  applied: boolean;
  dateBookable: boolean;
  dateConflictReason?: string;
}

export interface OpenGigPage {
  items: ArtistGig[];
  nextCursor: string | null;
}

export interface PaymentOrder {
  orderId: string;
  amountPaise: number;
  currency: "INR";
  /** Razorpay's public key id. */
  keyId: string;
}

export interface PaymentReceipt {
  receiptNumber: string;
  bookingId: string;
  /** When the money was captured (ISO). */
  paidAt: string;
  clientName: string;
  artistName: string;
  eventTitle: string;
  eventDate: string;
  city: string;
  agreedPaise: number;
  serviceFeePaise: number;
  totalPaise: number;
  razorpayPaymentId: string;
  refunds: Array<{ amountPaise: number; status: "pending" | "processed" | "failed"; reason: string; at: string }>;
}

export interface PaymentVerification {
  bookingId: string;
  bookingStatus: BookingLifecycleStatus;
  paymentStatus: PaymentStatus;
}

export interface EarningsFilters {
  group?: EarningsGroup;
  /** Date range (IST, inclusive) on when the client paid. */
  from?: string;
  to?: string;
  cursor?: string;
}

export interface EarningsRow {
  payoutId: string;
  bookingId: string;
  eventTitle: string;
  eventDate: string;
  city: string;
  clientName: string;
  agreedPaise: number;
  commissionPaise: number;
  receivePaise: number;
  status: PayoutStatus;
  bookedAt: string;
  releaseAfter: string | null;
  paidAt: string | null;
  utr: string;
}

export interface EarningsLedgerPage {
  items: EarningsRow[];
  nextCursor: string | null;
}

export type EarningsSummaryResult = EarningsSummary & { since: string };

export interface PayoutSettings {
  mode: PayoutMode;
  /** Only ever the masked form. */
  method: { kind: "upi" | "bank"; masked: string; updatedAt: string } | null;
  /** Route only. */
  setupStatus: LinkedAccountStatus | null;
}

export interface ArtistDashboard {
  nextActions: NextAction[];
  /** Next confirmed bookings, soonest first, three at most. */
  upcoming: { bookingId: string; title: string; otherPartyName: string; city: string; eventDate: string; status: BookingLifecycleStatus; amountPaise: number }[];
  counts: { openApplications: number; pendingInquiries: number; activeBookings: number };
  earnings: { heldPaise: number; releasablePaise: number; paidThisMonthPaise: number };
  gigs: { id: string; title: string; city: string; eventDate: string; budgetMinPaise: number; budgetMaxPaise: number; matchReasons: string[] }[];
  reviews: { ratingAvg: number; ratingCount: number; latest: PublicArtistReview[] };
  responseLabel: string;
  checklist: ChecklistItem[] | null;
  /** Nothing has happened yet. */
  newArtist: boolean;
  profileSlug: string | null;
}

export interface ClientDashboard {
  nextActions: ClientNextAction[];
  upcoming: {
    bookingId: string;
    title: string;
    artistName: string;
    city: string;
    eventDate: string;
    amountPaise: number;
  }[];
  counts: {
    openGigs: number;
    newApplicants: number;
    liveNegotiations: number;
    activeBookings: number;
  };
  spend: {
    thisMonthPaise: number;
    lifetimePaise: number;
    heldUpcomingPaise: number;
  };
  recommended: import("../../domain/artistSearch").ArtistCardDto[];
  recentActivity: {
    id: string;
    kind: "applicant" | "offer" | "payment" | "review";
    title: string;
    detail: string;
    createdAt: string;
    path: string;
  }[];
  checklist: { id: string; label: string; done: boolean; path: string }[] | null;
  newClient: boolean;
}

export interface CancellationResult {
  status: "cancelled";
  /** What goes back to the client. */
  refundPaise: number;
  /** An artist cancellation counts against the artist. */
  strike: boolean;
  /** This cancellation reached the limit and paused the profile. */
  profilePaused: boolean;
}

export interface BookingCancellationPreview {
  refundPaise: number;
  band: "full" | "half" | "none";
  daysBeforeEvent: number;
  requiresTypedConfirmation: boolean;
  paymentCollected: boolean;
  needsManualReview: boolean;
}

export interface DisputeStatementInput {
  bookingId: string;
  details: string;
  /** Confirmed `disputeEvidence` uploads (their public ids). */
  evidenceIds: string[];
}

export interface MarketplaceApi {
  readonly provider: "demo" | "clerk";
  snapshot(): Promise<MarketplaceSnapshot>;

  // Account & roles
  me(): Promise<SessionProfile>;
  updateAccount(patch: Partial<Pick<UserAccount, "displayName" | "city" | "avatarUrl">>): Promise<void>;
  /** Optional. Shared only after a booking is confirmed; never used to sign in. */
  setContactPhone(phone?: string): Promise<void>;
  /** Everything Cultgig holds about the signed-in person. */
  exportMyData(): Promise<Record<string, unknown>>;
  deleteAccount(): Promise<void>;
  acceptTerms(): Promise<void>;
  getArtistDashboard(): Promise<ArtistDashboard>;
  getClientDashboard(): Promise<ClientDashboard>;
  setActiveRole(role: MarketplaceRole): Promise<void>;
  addRole(role: MarketplaceRole): Promise<void>;
  updateSettings(patch: SettingsPatch): Promise<UserSettings>;
  requestDeactivation(): Promise<{ deactivated: true }>;

  // Onboarding
  saveArtistOnboarding(input: ArtistOnboardingInput, complete: boolean): Promise<void>;
  getOnboarding(): Promise<OnboardingProgress>;
  saveOnboardingStep(step: number, data: Record<string, unknown>): Promise<OnboardingProgress>;
  completeOnboarding(): Promise<OnboardingCompletion>;
  getClientOnboarding(): Promise<ClientOnboardingProgress>;
  saveClientOnboarding(input: ClientOnboardingInput, complete: boolean): Promise<ClientOnboardingProgress>;

  // Artist profile
  publishProfile(): Promise<{ published: true; missing: [] }>;
  unpublishProfile(): Promise<{ published: false }>;
  getMyArtistProfile(): Promise<ArtistProfile>;
  saveArtistProfile(patch: ArtistProfilePatch): Promise<{ saved: true; publishGate: import("../../domain/canPublish").PublishGateResult }>;
  updateArtistProfile(patch: ArtistProfilePatch): Promise<void>;
  checkSlug(slug: string): Promise<SlugAvailability>;
  /** The client's view of an artist: services, portfolio, reviews and 60 days of availability. */
  getPublicArtistProfile(slug: string): Promise<PublicArtistProfileDto>;
  /** The next page of one section, named by its cursor. */
  getPublicArtistProfile(slug: string, more: { portfolioCursor: PortfolioCursor }): Promise<{ portfolio: ProfilePage<PublicPortfolioItem, PortfolioCursor> }>;
  getPublicArtistProfile(slug: string, more: { reviewCursor: ReviewCursor }): Promise<{ reviews: ProfilePage<PublicReview, ReviewCursor> }>;
  getPublicArtist(slug: string, cursor?: { createdAt: string; id: string }): Promise<PublicArtistResult>;
  /** Server-side, cursor-paginated artist discovery. Returns public cards only. */
  searchArtists(input: SearchArtistsInput): Promise<SearchArtistsResult>;
  /** Category counts, top cities and the price range for the filters. Cached on the server. */
  getSearchFacets(filters?: { category?: CategorySlug; city?: string }): Promise<SearchFacets>;
  listMyServices(): Promise<ManagedService[]>;
  createService(input: ServiceInput): Promise<ManagedService>;
  updateService(serviceId: string, patch: Partial<ServiceInput>): Promise<ManagedService>;
  toggleService(serviceId: string, isActive: boolean): Promise<ManagedService>;
  deleteService(serviceId: string): Promise<{ deactivated: boolean }>;
  listMyPortfolio(): Promise<PortfolioItem[]>;
  addPortfolioItem(item: AddPortfolioItemInput): Promise<PortfolioItem>;
  updatePortfolioItem(itemId: string, patch: PortfolioItemPatch): Promise<void>;
  removePortfolioItem(itemId: string): Promise<void>;
  reorderPortfolio(orderedIds: string[]): Promise<void>;
  setCoverItem(itemId: string): Promise<void>;
  setUnavailableDates(dates: string[]): Promise<void>;
  getMyAvailability(from: string, to: string): Promise<ArtistAvailability>;
  saveAvailabilityRules(rules: ArtistAvailabilityRules): Promise<void>;
  blockDates(dates: string[], reason?: string): Promise<void>;
  unblockDates(dates: string[]): Promise<void>;
  getPublicAvailability(slug: string, from: string, to: string): Promise<PublicAvailability>;
  /** Up to four artists in one request. An artist who isn't published is missing from the answer. */
  getPublicAvailabilityMany(slugs: string[], from: string, to: string): Promise<Record<string, PublicAvailability>>;

  // Client
  /** Pass the state you want to end in, so a retry can't flip it back. Omit to flip. */
  toggleSavedArtist(artistProfileId: string, saved?: boolean): Promise<boolean>;
  /** Newest first. Artists who are no longer published are left out and counted. */
  listSavedArtists(cursor?: string): Promise<SavedArtistsPage>;

  // Gigs
  saveGig(input: GigDraftInput, options: { gigId?: string; publish: boolean }): Promise<EventGig>;
  saveGigDraft(patch: GigPostingPatch, gigId?: string): Promise<{ id: string }>;
  publishGig(gigId: string): Promise<{ id: string }>;
  setGigStatus(gigId: string, status: Extract<GigStatus, "paused" | "open" | "closed">): Promise<void>;
  listMyGigs(filters?: { status?: GigStatus; cursor?: string }): Promise<ClientGigPage>;
  getMyGig(gigId: string): Promise<ClientGigDetail>;
  listGigApplicants(filters: {
    gigId: string;
    status?: ApplicationStatus;
    sort?: GigApplicantSort;
    cursor?: string;
  }): Promise<GigApplicantPage>;
  listOpenGigs(filters?: OpenGigFilters): Promise<OpenGigPage>;
  getGig(gigId: string): Promise<ArtistGig>;
  saveOpenGig(gigId: string): Promise<{ saved: true }>;
  unsaveGig(gigId: string): Promise<{ saved: false }>;
  listSavedGigs(): Promise<ArtistGig[]>;

  // Applications
  applyToGig(input: ApplicationInput): Promise<GigApplication>;
  withdrawApplication(applicationId: string): Promise<void>;
  listMyApplications(filters?: { status?: ApplicationStatus; cursor?: string }): Promise<ApplicationPage>;
  setApplicationStatus(
    applicationId: string,
    status: Extract<ApplicationStatus, "shortlisted" | "declined">,
    reason?: ApplicationDeclineReason,
  ): Promise<void>;
  openApplicationConversation(applicationId: string): Promise<string>;

  // Conversations & proposals
  listConversations(): Promise<ChatConversationListItem[]>;
  getMessages(conversationId: string, afterCursor?: string, limit?: number): Promise<ChatMessagePage>;
  /** The inquiries sent to the artist. Pass `"client"` for the ones the client sent. */
  listMyInquiries(): Promise<ArtistInquiry[]>;
  listMyInquiries(as: "client"): Promise<ClientInquiry[]>;
  respondToInquiry(input: InquiryResponseInput): Promise<InquiryResponseResult>;
  createInquiry(params: { artistProfileId: string; inquiry: InquiryDetails; message: string }): Promise<string>;
  sendMessage(
    conversationId: string,
    body: string,
    attachments?: { publicId: string; url: string; kind: "image" }[],
  ): Promise<ChatMessage>;
  markConversationRead(conversationId: string): Promise<void>;
  blockConversation(conversationId: string): Promise<void>;
  sendProposal(conversationId: string, draft: ProposalDraft): Promise<void>;
  respondToProposal(conversationId: string, proposalId: string, expectedVersion: number, response: ProposalResponse, reason?: string): Promise<string | null>;
  withdrawProposal(conversationId: string, proposalId: string): Promise<void>;

  // Bookings & payments
  listMyBookings(filters?: BookingListFilters): Promise<BookingPage>;
  getBooking(bookingId: string): Promise<BookingDetails>;
  markEventStarted(bookingId: string): Promise<void>;
  markEventCompleted(bookingId: string): Promise<void>;
  /** Records a report for support; also opens a dispute when work is under way. */
  reportProblem(bookingId: string, reason: string): Promise<{ disputed: boolean }>;
  transitionBooking(bookingId: string, to: BookingLifecycleStatus, reason?: string): Promise<void>;
  confirmCompletion(bookingId: string): Promise<void>;
  /** Refunds, strikes and releasing the date follow from who cancels and when. Safe to repeat. */
  cancelBooking(bookingId: string, reason: string): Promise<CancellationResult>;
  previewCancellation(bookingId: string): Promise<BookingCancellationPreview>;
  /** Freezes the payout until staff decide. */
  openDispute(input: DisputeStatementInput & { reason: string }): Promise<{ status: "disputed" }>;
  respondToDispute(input: DisputeStatementInput): Promise<{ added: true }>;
  /** Demo mode only: confirm without collecting money. Production confirmation comes from a verified payment webhook. */
  confirmBookingWithoutPayment(bookingId: string): Promise<void>;
  /** The server works out the amount; production confirmation then arrives by webhook. */
  createPaymentOrder(bookingId: string): Promise<PaymentOrder>;
  /** The signed-in client's own receipt; amounts come from the booking's fee snapshot. */
  getPaymentReceipt(bookingId: string): Promise<PaymentReceipt>;
  /** Checks a checkout response and reports where the booking stands. Changes nothing. */
  verifyPayment(response: { orderId: string; paymentId: string; signature: string }): Promise<PaymentVerification>;

  // Earnings & payouts (the signed-in artist's own)
  getEarningsSummary(): Promise<EarningsSummaryResult>;
  listEarnings(filters?: EarningsFilters): Promise<EarningsLedgerPage>;
  getCommissionStatement(bookingId: string): Promise<EarningsRow & { artistName: string }>;
  getPayoutSettings(): Promise<PayoutSettings>;
  savePayoutMethod(method: PayoutMethodInput): Promise<PayoutSettings>;
  startPayoutSetup(): Promise<PayoutSettings>;

  // Notifications
  updateNotificationPrefs(patch: { eventReminderEmail: boolean }): Promise<void>;
  listNotifications(): Promise<MarketplaceNotification[]>;
  markNotificationRead(notificationId: string): Promise<void>;
  markAllRead(): Promise<void>;
  markAllNotificationsRead(): Promise<void>;
  getEmailQuota(): Promise<{ day: string; count: number; limit: number }>;

  // Trust & safety
  submitReview(bookingId: string, rating: number, text: string): Promise<{ reviewId: string; masked: boolean }>;
  listMyReviews(cursor?: ReviewCursor): Promise<ArtistReviewsPage>;
  listMyClientReviews(cursor?: ReviewCursor): Promise<ClientReviewPage>;
  replyToReview(reviewId: string, text: string): Promise<MyReview>;
  reportReview(reviewId: string, reason: string): Promise<void>;
  report(params: { targetType: ReportTargetType; targetId: string; reason: string; details: string }): Promise<void>;
  blockUser(userId: string): Promise<void>;
  /** Whether to show the first-booking explainer before this client's first payment. */
  getFirstBookingGuide(): Promise<{ show: boolean }>;
  /** Dismisses it for good, on the server. */
  dismissFirstBookingGuide(): Promise<{ show: boolean }>;
  createSupportTicket(ticket: SupportTicketInput): Promise<SupportTicket>;

  /** Demo mode only. */
  resetDemoData?(): Promise<void>;
  /** Subscribe to data changes (other tabs, realtime). Returns unsubscribe. */
  subscribe(listener: () => void): () => void;
}

export interface Backend {
  admin: AdminApi;
  auth: AuthApi;
  market: MarketplaceApi;
  media: MediaApi;
}

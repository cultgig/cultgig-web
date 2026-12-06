import { trusted } from "../lib/db";
import mongoose, { model, Schema } from "mongoose";

// `models` is not a named export under Node's ESM loader, so read it from the default export.
const { models } = mongoose;
import { agreedPaiseField, allowedSocialUrl, derivedPaiseField, isSmallJsonObject, safeWebsiteUrl } from "./fields";
import { isValidArtistSlug } from "../../../src/domain/artistSlug.js";
import { isDateOnly, istDateTimeToDate } from "../../../src/domain/availability.js";

const objectId = Schema.Types.ObjectId;
const timestamped = { timestamps: true, strict: true } as const;
const noIdStrict = { _id: false, strict: true } as const;

const imageSchema = new Schema({
  publicId: { type: String, default: "", maxlength: 256 },
  url: { type: String, default: "", maxlength: 2_048 },
}, noIdStrict);

const socialsSchema = new Schema({
  instagram: {
    type: String,
    default: "",
    maxlength: 200,
    validate: {
      validator: (value: string) => !value
        || allowedSocialUrl(value, ["instagram.com", "www.instagram.com"])
        || /^@?[a-zA-Z0-9._]{1,30}$/.test(value),
      message: "Instagram URLs must use an allowed secure host.",
    },
  },
  youtube: {
    type: String,
    default: "",
    maxlength: 200,
    validate: {
      validator: (value: string) => !value
        || allowedSocialUrl(value, ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"])
        || /^@[a-zA-Z0-9._-]{1,60}$/.test(value),
      message: "YouTube URLs must use an allowed secure host.",
    },
  },
  website: {
    type: String,
    default: "",
    maxlength: 200,
    validate: {
      validator: safeWebsiteUrl,
      message: "Website URLs must be secure public web addresses without credentials or IP hosts.",
    },
  },
}, noIdStrict);

const responseStatsSchema = new Schema({
  medianReplyMinutes: {
    type: Number,
    min: 0,
    default: null,
    validate: (value: number | null) => value === null || Number.isInteger(value),
  },
  recentReplyMinutes: {
    type: [{ type: Number, min: 0, validate: Number.isInteger }],
    default: [],
    validate: { validator: (values: number[]) => values.length <= 20, message: "Keep only the latest 20 reply samples." },
  },
}, noIdStrict);

const artistProfileSchema = new Schema({
  userId: { type: objectId, ref: "User", required: true },
  slug: {
    type: String,
    required: true,
    trim: true,
    lowercase: true,
    minlength: 3,
    maxlength: 40,
    validate: {
      validator: (value: string) => isValidArtistSlug(value),
      message: "This profile slug is reserved.",
    },
  },
  displayName: { type: String, required: true, trim: true, maxlength: 120 },
  tagline: { type: String, default: "", maxlength: 90 },
  bio: { type: String, default: "", maxlength: 1_500 },
  primaryCategory: { type: String, required: true, trim: true, maxlength: 80 },
  secondaryCategories: {
    type: [{ type: String, trim: true, maxlength: 80 }],
    default: [],
    validate: { validator: (values: string[]) => values.length <= 3, message: "Choose no more than three secondary categories." },
  },
  city: { type: String, required: true, trim: true, maxlength: 80 },
  state: { type: String, default: "", trim: true, maxlength: 80 },
  serviceCities: { type: [{ type: String, trim: true, maxlength: 80 }], default: [] },
  travel: { type: String, enum: ["local", "regional", "nationwide", "remote", "flexible"], default: "local" },
  travelRadiusKm: { type: Number, min: 0, max: 20_000, default: 0, validate: Number.isInteger },
  artistFormat: { type: String, enum: ["solo", "group"], default: "solo" },
  equipmentNotes: { type: String, default: "", maxlength: 1_000 },
  languages: { type: [{ type: String, trim: true, maxlength: 60 }], default: [] },
  experienceYears: { type: Number, min: 0, max: 80, default: 0, validate: Number.isInteger },
  socials: { type: socialsSchema, default: () => ({}) },
  avatar: { type: imageSchema, default: () => ({}) },
  cover: { type: imageSchema, default: () => ({}) },
  quickAnswers: {
    type: Schema.Types.Mixed,
    default: () => ({}),
    validate: {
      validator: (value: unknown) => isSmallJsonObject(value),
      message: "Quick answers must be a small JSON object.",
    },
  },
  tattooHygieneConfirmedAt: { type: Date, default: null },
  status: { type: String, enum: ["draft", "published", "paused", "suspended"], default: "draft" },
  /** Set by staff or by repeated cancellations. The artist can't publish while it is on. */
  staffHold: { type: Boolean, default: false },
  publishedAt: { type: Date, default: null },
  slugChangedAt: { type: Date, default: null },
  ratingAvg: { type: Number, min: 0, max: 5, default: 0 },
  ratingCount: { type: Number, min: 0, default: 0, validate: Number.isInteger },
  completedBookings: { type: Number, min: 0, default: 0, validate: Number.isInteger },
  /**
   * Cheapest and dearest active service, in paise. Denormalised so search can filter and sort on
   * price with an index; null when there is no active service. See modules/search/pricing.ts.
   */
  minServicePricePaise: { type: Number, min: 0, default: null, validate: (value: number | null) => value === null || Number.isInteger(value) },
  maxServicePricePaise: { type: Number, min: 0, default: null, validate: (value: number | null) => value === null || Number.isInteger(value) },
  responseStats: { type: responseStatsSchema, default: () => ({}) },
  /** Razorpay Route. Nothing about KYC or bank details is kept here, by design. */
  razorpayLinkedAccountId: { type: String, maxlength: 64, default: undefined, select: false },
  payoutAccountStatus: { type: String, enum: ["created", "needs_clarification", "activated", "rejected"], default: undefined, select: false },
}, timestamped);
artistProfileSchema.index({ userId: 1 }, { unique: true });
artistProfileSchema.index({ slug: 1 }, { unique: true });
artistProfileSchema.index({ razorpayLinkedAccountId: 1 }, { sparse: true });
artistProfileSchema.index({ status: 1, _id: 1 });
// A collection may hold one text index: extend this one, never add a second.
artistProfileSchema.index(
  { displayName: "text", tagline: "text", bio: "text" },
  { name: "artistTextIndex", weights: { displayName: 10, tagline: 5, bio: 1 } },
);
artistProfileSchema.index({ status: 1, primaryCategory: 1, city: 1, ratingAvg: -1 });
artistProfileSchema.index({ status: 1, city: 1, publishedAt: -1 });
artistProfileSchema.index({ status: 1, minServicePricePaise: 1 });
export const ArtistProfileModel = models.ArtistProfile ?? model("ArtistProfile", artistProfileSchema, "artistProfiles");

const slugReservationSchema = new Schema({
  slug: { type: String, required: true, trim: true, lowercase: true, maxlength: 40 },
  ownerId: { type: objectId, ref: "User", required: true },
  profileId: { type: objectId, ref: "ArtistProfile", required: true },
  expiresAt: { type: Date, default: null },
}, timestamped);
slugReservationSchema.index({ slug: 1 }, { unique: true });
slugReservationSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0, partialFilterExpression: { expiresAt: { $type: "date" } } },
);
export const SlugReservationModel = models.SlugReservation ?? model("SlugReservation", slugReservationSchema, "slugReservations");

const portfolioItemSchema = new Schema({
  artistId: { type: objectId, ref: "ArtistProfile", required: true },
  kind: { type: String, enum: ["image", "video", "audio", "link"], required: true },
  publicId: { type: String, default: "", maxlength: 256 },
  externalVideoId: { type: String, default: "", maxlength: 11 },
  url: { type: String, required: true, maxlength: 2_048 },
  posterUrl: { type: String, default: "", maxlength: 2_048 },
  durationSec: { type: Number, min: 0, default: null, validate: (value: number | null) => value === null || Number.isInteger(value) },
  bytes: { type: Number, min: 0, max: 1_000_000_000, default: 0, validate: Number.isInteger },
  title: { type: String, required: true, trim: true, maxlength: 80 },
  caption: { type: String, default: "", maxlength: 240 },
  order: { type: Number, min: 0, default: 0, validate: Number.isInteger },
  isCover: { type: Boolean, default: false },
  status: { type: String, enum: ["active", "removed"], default: "active" },
}, timestamped);
portfolioItemSchema.index({ artistId: 1, order: 1 });
portfolioItemSchema.index(
  { artistId: 1 },
  { unique: true, partialFilterExpression: { isCover: true, status: "active" } },
);
export const PortfolioItemModel = models.PortfolioItem ?? model("PortfolioItem", portfolioItemSchema, "portfolioItems");

const addOnSchema = new Schema({
  title: { type: String, required: true, trim: true, maxlength: 100 },
  pricePaise: agreedPaiseField,
}, noIdStrict);

const serviceSchema = new Schema({
  artistId: { type: objectId, ref: "ArtistProfile", required: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  category: { type: String, required: true, trim: true, maxlength: 80 },
  description: { type: String, default: "", maxlength: 2_000 },
  basePricePaise: agreedPaiseField,
  unit: { type: String, enum: ["per_event", "per_hour", "per_day", "per_piece"], required: true },
  minHours: { type: Number, min: 0, default: null },
  durationMinutes: { type: Number, min: 0, default: null, validate: (value: number | null) => value === null || Number.isInteger(value) },
  inclusions: { type: [{ type: String, trim: true, maxlength: 200 }], default: [] },
  addOns: { type: [addOnSchema], default: [] },
  travelFeePaise: { ...agreedPaiseField, default: 0 },
  isActive: { type: Boolean, default: true },
}, timestamped);
serviceSchema.index({ artistId: 1, isActive: 1 });
export const ServiceModel = models.Service ?? model("Service", serviceSchema, "services");

const weeklyRuleSchema = new Schema({
  day: { type: Number, required: true, min: 0, max: 6, validate: Number.isInteger },
  available: { type: Boolean, required: true },
}, noIdStrict);

const availabilityRuleSchema = new Schema({
  artistId: { type: objectId, ref: "ArtistProfile", required: true },
  weekly: { type: [weeklyRuleSchema], default: [] },
  leadTimeDays: { type: Number, min: 0, default: 0, validate: Number.isInteger },
  maxBookingsPerDay: { type: Number, min: 1, default: 1, validate: Number.isInteger },
  reservationRevision: { type: Number, min: 0, default: 0, validate: Number.isInteger, select: false },
}, timestamped);
availabilityRuleSchema.index({ artistId: 1 }, { unique: true });
export const AvailabilityRuleModel = models.AvailabilityRule ?? model("AvailabilityRule", availabilityRuleSchema, "availabilityRules");

const blockedDateSchema = new Schema({
  artistId: { type: objectId, ref: "ArtistProfile", required: true },
  date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/, validate: isDateOnly },
  reason: { type: String, enum: ["manual", "booking", "hold"], required: true },
  note: { type: String, default: "", maxlength: 200 },
  bookingId: { type: objectId, ref: "Booking", default: undefined },
}, timestamped);
blockedDateSchema.index({ artistId: 1, date: 1, reason: 1, bookingId: 1 }, { unique: true });
blockedDateSchema.index({ bookingId: 1 }, { sparse: true });
// "Who is blocked on this day?" for artist search. The index above leads with artistId.
blockedDateSchema.index({ date: 1, artistId: 1 });
export const BlockedDateModel = models.BlockedDate ?? model("BlockedDate", blockedDateSchema, "blockedDates");

const gigSchema = new Schema({
  clientId: { type: objectId, ref: "User", required: true },
  title: { type: String, required(this: { status?: string }) { return this.status !== "draft"; }, trim: true, maxlength: 160, default: "" },
  category: { type: String, required(this: { status?: string }) { return this.status !== "draft"; }, trim: true, maxlength: 80, default: "" },
  secondaryCategories: { type: [{ type: String, trim: true, maxlength: 80 }], default: [] },
  description: { type: String, required(this: { status?: string }) { return this.status !== "draft"; }, maxlength: 4_000, default: "" },
  city: { type: String, required(this: { status?: string }) { return this.status !== "draft"; }, trim: true, maxlength: 80, default: "" },
  venueType: { type: String, enum: ["indoor", "outdoor", "both", "online"], default: "indoor" },
  urgent: { type: Boolean, default: false },
  eventDate: { type: String, required(this: { status?: string }) { return this.status !== "draft"; }, match: /^\d{4}-\d{2}-\d{2}$/, validate: { validator: (value: string) => !value || isDateOnly(value) }, default: "" },
  startTime: { type: String, required(this: { status?: string }) { return this.status !== "draft"; }, match: /^(?:[01]\d|2[0-3]):[0-5]\d$/, default: "19:00" },
  eventStartsAt: { type: Date, required(this: { status?: string }) { return this.status !== "draft"; }, default: null },
  durationHours: { type: Number, required(this: { status?: string }) { return this.status !== "draft"; }, min: 1, max: 24 },
  endTime: { type: String, default: "", match: /^(?:(?:[01]\d|2[0-3]):[0-5]\d)?$/ },
  venueArea: { type: String, default: "", maxlength: 120 },
  workingMode: { type: String, enum: ["on_site", "remote"], default: "on_site" },
  artistsNeeded: { type: Number, min: 1, max: 100, default: 1, validate: Number.isInteger },
  headcount: { type: Number, min: 1, max: 50, default: undefined, validate: Number.isInteger },
  durationSummary: { type: String, default: "", maxlength: 160 },
  requirements: { type: String, default: "", maxlength: 2_000 },
  deliverables: { type: String, default: "", maxlength: 2_000 },
  specialInstructions: { type: String, default: "", maxlength: 2_000 },
  references: { type: String, default: "", maxlength: 2_000 },
  equipmentAndSpaceNotes: { type: String, default: "", maxlength: 2_000 },
  budgetMode: { type: String, enum: ["fixed", "range", "open_to_quotes"], default: "range" },
  budgetMinPaise: { ...agreedPaiseField, required(this: { status?: string }) { return this.status !== "draft"; }, default: undefined },
  budgetMaxPaise: { ...agreedPaiseField, required(this: { status?: string }) { return this.status !== "draft"; }, default: undefined },
  travelCovered: { type: Boolean, default: false },
  experiencePreference: { type: String, default: "", maxlength: 120 },
  locationPreference: { type: String, default: "", maxlength: 120 },
  status: { type: String, enum: ["draft", "open", "paused", "filled", "closed"], default: "draft" },
  publishedAt: { type: Date, default: null },
  expiresAt: { type: Date, required(this: { status?: string }) { return this.status !== "draft"; }, default: null },
}, timestamped);
gigSchema.pre("validate", function deriveEventStartFromIST() {
  if (this.eventDate && this.startTime && isDateOnly(this.eventDate) && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(this.startTime)) {
    this.eventStartsAt = istDateTimeToDate(this.eventDate, this.startTime);
  }
});
gigSchema.index({ status: 1, category: 1, city: 1, eventDate: 1 });
gigSchema.index({ status: 1, expiresAt: 1, createdAt: -1, _id: -1 });
gigSchema.index({ status: 1, expiresAt: 1, eventDate: 1, createdAt: -1, _id: -1 });
gigSchema.index({ title: "text" });
gigSchema.index({ status: 1, expiresAt: 1, budgetMaxPaise: -1, createdAt: -1, _id: -1 });
export const GigModel = models.Gig ?? model("Gig", gigSchema, "gigs");

const savedGigSchema = new Schema({
  artistId: { type: objectId, ref: "ArtistProfile", required: true },
  gigId: { type: objectId, ref: "Gig", required: true },
}, timestamped);
savedGigSchema.index({ artistId: 1, gigId: 1 }, { unique: true });
savedGigSchema.index({ artistId: 1, createdAt: -1 });
export const SavedGigModel = models.SavedGig ?? model("SavedGig", savedGigSchema, "savedGigs");

const applicationSchema = new Schema({
  gigId: { type: objectId, ref: "Gig", required: true },
  artistId: { type: objectId, ref: "ArtistProfile", required: true },
  coverNote: { type: String, default: "", maxlength: 800 },
  /** Digest of the note with case, spacing and punctuation removed, to spot copy-paste spam. */
  coverNoteHash: { type: String, default: "", maxlength: 64 },
  quotePaise: agreedPaiseField,
  serviceId: { type: objectId, ref: "Service", default: undefined },
  status: { type: String, enum: ["submitted", "shortlisted", "in_negotiation", "accepted", "declined", "withdrawn"], default: "submitted" },
}, timestamped);
applicationSchema.index({ artistId: 1, coverNoteHash: 1, createdAt: -1 });
applicationSchema.index({ gigId: 1, artistId: 1 }, { unique: true });
applicationSchema.index({ gigId: 1, status: 1 });
applicationSchema.index({ artistId: 1, status: 1, createdAt: -1, _id: -1 });
applicationSchema.index({ artistId: 1, createdAt: -1, _id: -1 });
export const ApplicationModel = models.Application ?? model("Application", applicationSchema, "applications");

/** Applications sent by an artist on one IST day. Counted atomically to enforce the daily limit. */
const applicationQuotaSchema = new Schema({
  artistId: { type: objectId, ref: "ArtistProfile", required: true },
  day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  count: { type: Number, required: true, min: 0, default: 0, validate: Number.isInteger },
}, timestamped);
applicationQuotaSchema.index({ artistId: 1, day: 1 }, { unique: true });
applicationQuotaSchema.index({ createdAt: 1 }, { expireAfterSeconds: 3 * 24 * 60 * 60 });
export const ApplicationQuotaModel = models.ApplicationQuota ?? model("ApplicationQuota", applicationQuotaSchema, "applicationQuotas");

const inquirySchema = new Schema({
  artistId: { type: objectId, ref: "ArtistProfile", required: true },
  clientId: { type: objectId, ref: "User", required: true },
  serviceId: { type: objectId, ref: "Service", default: undefined },
  eventTitle: { type: String, required: true, trim: true, maxlength: 120 },
  eventType: { type: String, required: true, trim: true, maxlength: 80 },
  eventDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/, validate: isDateOnly },
  eventTime: { type: String, default: "", match: /^(?:|(?:[01]\d|2[0-3]):[0-5]\d)$/ },
  city: { type: String, required: true, maxlength: 80 },
  venue: { type: String, default: "", maxlength: 160 },
  duration: { type: String, default: "", maxlength: 80 },
  requirements: { type: String, default: "", maxlength: 1_000 },
  budgetPaise: { ...agreedPaiseField, required: false, default: undefined },
  budgetMinPaise: { ...agreedPaiseField, required: false, default: undefined },
  message: { type: String, required: true, maxlength: 2_000 },
  status: { type: String, enum: ["open", "declined", "expired", "offer_sent"], default: "open", required: true },
  expiresAt: { type: Date, required: true },
  firstRespondedAt: { type: Date, default: null },
  declineReason: {
    type: String,
    enum: ["date_unavailable", "outside_service_area", "budget_mismatch", "not_a_fit", "other", null],
    default: null,
  },
}, timestamped);
inquirySchema.index(
  { artistId: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { status: "open" } },
);
inquirySchema.index({ artistId: 1, status: 1, expiresAt: 1, createdAt: -1 });
inquirySchema.index({ clientId: 1, createdAt: -1 });
inquirySchema.index({ status: 1, expiresAt: 1 });
export const InquiryModel = models.Inquiry ?? model("Inquiry", inquirySchema, "inquiries");

const inquiryQuotaSchema = new Schema({
  clientId: { type: objectId, ref: "User", required: true },
  day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  count: { type: Number, required: true, min: 0, default: 0, validate: Number.isInteger },
}, timestamped);
inquiryQuotaSchema.index({ clientId: 1, day: 1 }, { unique: true });
inquiryQuotaSchema.index({ createdAt: 1 }, { expireAfterSeconds: 3 * 24 * 60 * 60 });
export const InquiryQuotaModel = models.InquiryQuota ?? model("InquiryQuota", inquiryQuotaSchema, "inquiryQuotas");

const savedArtistSchema = new Schema({
  clientId: { type: objectId, ref: "User", required: true },
  artistId: { type: objectId, ref: "ArtistProfile", required: true },
}, { ...timestamped, timestamps: { createdAt: true, updatedAt: false } });
savedArtistSchema.index({ clientId: 1, artistId: 1 }, { unique: true });
savedArtistSchema.index({ clientId: 1, createdAt: -1, _id: -1 });
export const SavedArtistModel = models.SavedArtist ?? model("SavedArtist", savedArtistSchema, "savedArtists");

const conversationContextSchema = new Schema({
  type: { type: String, enum: ["gig", "inquiry", "booking"], required: true },
  refId: { type: objectId, required: true },
}, noIdStrict);

const conversationSchema = new Schema({
  participants: {
    type: [{ type: objectId, ref: "User" }],
    required: true,
    validate: { validator: (users: unknown[]) => users.length === 2, message: "A conversation must have exactly two participants." },
  },
  participantsKey: { type: String, required: true, select: false },
  context: { type: conversationContextSchema, required: true },
  lastMessageAt: { type: Date, default: null },
  lastMessagePreview: { type: String, default: "", maxlength: 240 },
  unread: { type: Map, of: { type: Number, min: 0, validate: Number.isInteger }, default: () => new Map() },
  contactsUnlocked: { type: Boolean, default: false },
  blockedBy: { type: [{ type: objectId, ref: "User" }], default: [] },
  sendCooldowns: {
    type: [{
      userId: { type: objectId, ref: "User", required: true },
      until: { type: Date, required: true },
    }],
    default: [],
  },
}, timestamped);
conversationSchema.pre("validate", function setParticipantsKey() {
  if (this.participants?.length === 2) {
    this.participantsKey = this.participants.map((participant) => participant.toString()).sort().join(":");
  }
});
// One conversation per pair and subject, so each booking has its own thread and offers.
conversationSchema.index({ participantsKey: 1, "context.refId": 1 }, { unique: true });
conversationSchema.index({ participants: 1, lastMessageAt: -1 });
export const ConversationModel = models.Conversation ?? model("Conversation", conversationSchema, "conversations");

const messageAttachmentSchema = new Schema({
  publicId: { type: String, required: true, maxlength: 256 },
  url: { type: String, required: true, maxlength: 2_048 },
  kind: { type: String, enum: ["image", "video", "audio", "link"], required: true },
}, noIdStrict);

const messageSchema = new Schema({
  conversationId: { type: objectId, ref: "Conversation", required: true },
  senderId: {
    type: objectId,
    ref: "User",
    required: function requiresSender(this: { system?: boolean }) { return !this.system; },
    default: null,
  },
  kind: { type: String, enum: ["user", "system"], default: "user", required: true },
  system: { type: Boolean, default: false },
  body: { type: String, required: true, maxlength: 2_000 },
  flags: {
    type: new Schema({
      masked: { type: Boolean, default: false },
      reason: { type: [{ type: String, maxlength: 60 }], default: [] },
    }, noIdStrict),
    default: () => ({}),
  },
  attachments: { type: [messageAttachmentSchema], default: [] },
}, timestamped);
messageSchema.index({ conversationId: 1, createdAt: 1 });
messageSchema.index({ conversationId: 1, _id: 1 });
messageSchema.index({ senderId: 1, "flags.masked": 1, createdAt: -1 });
export const MessageModel = models.Message ?? model("Message", messageSchema, "messages");

const messageOriginalSchema = new Schema({
  messageId: { type: objectId, ref: "Message", required: true },
  body: { type: String, required: true, maxlength: 2_000, select: false },
  expiresAt: { type: Date, required: true, default: () => new Date(Date.now() + 90 * 24 * 60 * 60 * 1000) },
}, timestamped);
messageOriginalSchema.index({ messageId: 1 }, { unique: true });
messageOriginalSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export const MessageOriginalModel = models.MessageOriginal ?? model("MessageOriginal", messageOriginalSchema, "messageOriginals");

const chatAbuseQueueSchema = new Schema({
  conversationId: { type: objectId, ref: "Conversation", required: true },
  userId: { type: objectId, ref: "User", required: true },
  strikeCount: { type: Number, required: true, min: 1, validate: Number.isInteger },
  cooldownUntil: { type: Date, required: true },
  status: { type: String, enum: ["open", "reviewed"], default: "open", required: true },
}, timestamped);
chatAbuseQueueSchema.index({ status: 1, createdAt: 1 });
chatAbuseQueueSchema.index({ status: 1, _id: 1 });
chatAbuseQueueSchema.index({ conversationId: 1, userId: 1, createdAt: -1 });
export const ChatAbuseQueueModel = models.ChatAbuseQueue ?? model("ChatAbuseQueue", chatAbuseQueueSchema, "chatAbuseQueue");

const offerSchema = new Schema({
  bookingId: { type: objectId, ref: "Booking", required: true },
  bookingVersion: { type: Number, required: true, min: 1, default: 1, validate: Number.isInteger },
  version: { type: Number, required: true, min: 1, validate: Number.isInteger },
  fromRole: { type: String, enum: ["artist", "client"], required: true },
  amountPaise: agreedPaiseField,
  message: { type: String, default: "", maxlength: 2_000 },
  status: { type: String, enum: ["pending", "accepted", "declined", "superseded", "expired", "withdrawn"], default: "pending" },
  expiresAt: { type: Date, required: true },
}, timestamped);
offerSchema.index({ bookingId: 1, version: 1 }, { unique: true });
offerSchema.index({ bookingId: 1 }, { unique: true, partialFilterExpression: { status: "pending" } });
offerSchema.index({ status: 1, expiresAt: 1 });
export const OfferModel = models.Offer ?? model("Offer", offerSchema, "offers");

const feeSnapshotSchema = new Schema({
  agreedPaise: { ...agreedPaiseField, required: false },
  clientFeePaise: derivedPaiseField,
  clientTotalPaise: derivedPaiseField,
  artistCommissionPaise: derivedPaiseField,
  artistPayoutPaise: derivedPaiseField,
  cultgigRevenuePaise: derivedPaiseField,
}, noIdStrict);

const bookingStatusChangeSchema = new Schema({
  status: { type: String, required: true, maxlength: 40 },
  actorId: { type: objectId, ref: "User", default: null },
  actorRole: { type: String, enum: ["artist", "client", "system", "admin"], required: true },
  note: { type: String, default: "", maxlength: 600 },
  at: { type: Date, required: true },
}, noIdStrict);

const bookingSchema = new Schema({
  artistId: { type: objectId, ref: "User", required: true },
  clientId: { type: objectId, ref: "User", required: true },
  gigId: { type: objectId, ref: "Gig", default: undefined },
  applicationId: { type: objectId, ref: "Application", default: undefined },
  inquiryId: { type: objectId, ref: "Inquiry", default: undefined },
  serviceId: { type: objectId, ref: "Service", default: undefined },
  status: { type: String, enum: ["inquiry", "proposal_received", "negotiating", "offer_accepted", "awaiting_payment", "confirmed", "in_progress", "completion_pending", "completed", "cancelled", "disputed"], required: true },
  eventDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/, validate: isDateOnly },
  eventTime: { type: String, required: true, match: /^(?:[01]\d|2[0-3]):[0-5]\d$/ },
  eventStartsAt: { type: Date, required: true },
  city: { type: String, required: true, maxlength: 80 },
  agreedPaise: agreedPaiseField,
  feeSnapshot: { type: feeSnapshotSchema, required: true },
  awaitingPaymentUntil: { type: Date, default: null },
  completionDueAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
  /** Set once the payout hold has passed, so the release job never picks the booking up again. */
  payoutReleasableAt: { type: Date, default: null },
  statusHistory: { type: [bookingStatusChangeSchema], default: [] },
  cancelledBy: { type: String, enum: ["artist", "client", "system"], default: null },
  cancelReason: { type: String, default: "", maxlength: 600 },
  /** What a participant's cancellation did, so repeating it answers the same way. */
  cancellation: {
    type: new Schema({
      refundPaise: derivedPaiseField,
      strike: { type: Boolean, required: true },
      profilePaused: { type: Boolean, required: true },
      at: { type: Date, required: true },
    }, noIdStrict),
    default: undefined,
  },
  paymentStatus: { type: String, enum: ["provider_unavailable", "not_collected_demo", "pending", "paid", "failed", "refund_pending", "refunded"], default: "provider_unavailable" },
  version: { type: Number, min: 1, default: 1, validate: Number.isInteger },
}, timestamped);
bookingSchema.pre("validate", function deriveEventStartFromIST() {
  if (this.eventDate && this.eventTime) {
    this.eventStartsAt = istDateTimeToDate(this.eventDate, this.eventTime);
  }
});
bookingSchema.post("save", async function markGigFilledAfterConfirmation(booking) {
  if (booking.status !== "confirmed" || !booking.gigId) return;
  await GigModel.updateOne(
    { _id: booking.gigId, status: trusted({ $ne: "closed" }) },
    { $set: { status: "filled" } },
  ).session(booking.$session() ?? null).exec();
});
bookingSchema.index({ clientId: 1, status: 1, eventStartsAt: 1 });
bookingSchema.index({ artistId: 1, status: 1, eventStartsAt: 1 });
bookingSchema.index({ gigId: 1 });
bookingSchema.index({ status: 1, _id: 1 });
bookingSchema.index({ artistId: 1, "cancellation.at": 1 }, { partialFilterExpression: { "cancellation.strike": true } });
bookingSchema.index({ applicationId: 1 });
bookingSchema.index({ status: 1, awaitingPaymentUntil: 1 });
bookingSchema.index({ status: 1, eventStartsAt: 1 });
bookingSchema.index({ status: 1, completionDueAt: 1 });
bookingSchema.index({ status: 1, paymentStatus: 1, payoutReleasableAt: 1, completedAt: 1 });
export const BookingModel = models.Booking ?? model("Booking", bookingSchema, "bookings");

const paymentSchema = new Schema({
  bookingId: { type: objectId, ref: "Booking", required: true },
  razorpayOrderId: { type: String, required: true, trim: true, maxlength: 128 },
  razorpayPaymentId: { type: String, default: "", maxlength: 128 },
  termsVersion: { type: String, default: "", maxlength: 40 },
  refundPolicyVersion: { type: String, default: "", maxlength: 40 },
  consentAcceptedAt: { type: Date, default: null },
  amountPaise: derivedPaiseField,
  /** `captured` means money arrived but the booking was not confirmed with it (see `flagReason`). */
  status: { type: String, enum: ["created", "pending", "authorized", "captured", "paid", "failed", "refund_pending", "refunded"], required: true },
  capturedPaise: { ...derivedPaiseField, default: 0 },
  refundedPaise: { ...derivedPaiseField, default: 0 },
  capturedAt: { type: Date, default: null },
  flagReason: { type: String, default: "", maxlength: 300 },
  /** When this order last started waiting for money; reconciliation counts from here. */
  pendingSince: { type: Date, default: null },
  lastReconciledAt: { type: Date, default: null },
  lastEventId: { type: String, default: "", maxlength: 160 },
}, timestamped);
paymentSchema.index({ razorpayOrderId: 1 }, { unique: true });
paymentSchema.index({ bookingId: 1 });
paymentSchema.index({ razorpayPaymentId: 1 });
paymentSchema.index({ status: 1, pendingSince: 1, lastReconciledAt: 1 });
export const PaymentModel = models.Payment ?? model("Payment", paymentSchema, "payments");

const webhookEventSchema = new Schema({
  provider: { type: String, required: true, trim: true, maxlength: 40 },
  eventId: { type: String, required: true, trim: true, maxlength: 200 },
  type: { type: String, required: true, maxlength: 160 },
  receivedAt: { type: Date, required: true, default: Date.now },
  processedAt: { type: Date, default: null },
  payloadHash: { type: String, required: true, maxlength: 128 },
}, timestamped);
webhookEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });
webhookEventSchema.index({ receivedAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });
export const WebhookEventModel = models.WebhookEvent ?? model("WebhookEvent", webhookEventSchema, "webhookEvents");

const payoutSchema = new Schema({
  bookingId: { type: objectId, ref: "Booking", required: true },
  artistId: { type: objectId, ref: "User", required: true },
  amountPaise: derivedPaiseField,
  mode: { type: String, enum: ["route", "manual"], required: true },
  status: { type: String, enum: ["held", "releasable", "released", "pending_manual", "paid", "failed", "reversed"], default: "held" },
  razorpayTransferId: { type: String, default: "", maxlength: 128 },
  utr: { type: String, default: "", maxlength: 128 },
  paidAt: { type: Date, default: null },
  /** Unknown until the booking completes and the hold period starts. */
  releaseAfter: { type: Date, default: null },
  /** The release step leaves this payout alone until then. Null means as soon as possible. */
  nextAttemptAt: { type: Date, default: null },
  /** Route only: money moved to a linked account has to be pulled back. */
  reversalDue: { type: Boolean, default: false },
}, timestamped);
payoutSchema.index({ bookingId: 1 }, { unique: true });
payoutSchema.index({ status: 1, releaseAfter: 1 });
payoutSchema.index({ status: 1, nextAttemptAt: 1 });
payoutSchema.index({ artistId: 1, createdAt: -1 });
payoutSchema.index({ reversalDue: 1 }, { partialFilterExpression: { reversalDue: true } });
payoutSchema.index({ razorpayTransferId: 1 });
export const PayoutModel = models.Payout ?? model("Payout", payoutSchema, "payouts");

/** Manual mode: one per artist. Only ciphertext and a masked label are ever stored. */
const payoutMethodSchema = new Schema({
  userId: { type: objectId, ref: "User", required: true },
  kind: { type: String, enum: ["upi", "bank"], required: true },
  ciphertext: { type: String, required: true, maxlength: 2_000 },
  iv: { type: String, required: true, maxlength: 32 },
  authTag: { type: String, required: true, maxlength: 32 },
  masked: { type: String, required: true, maxlength: 120 },
}, timestamped);
payoutMethodSchema.index({ userId: 1 }, { unique: true });
export const PayoutMethodModel = models.PayoutMethod ?? model("PayoutMethod", payoutMethodSchema, "payoutMethods");

const refundSchema = new Schema({
  bookingId: { type: objectId, ref: "Booking", required: true },
  paymentId: { type: objectId, ref: "Payment", required: true },
  /** The captured Razorpay payment being returned; usually, but not always, the one on `paymentId`. */
  razorpayPaymentId: { type: String, default: "", maxlength: 128 },
  amountPaise: derivedPaiseField,
  reason: { type: String, required: true, maxlength: 600 },
  status: { type: String, enum: ["pending", "processed", "failed"], default: "pending" },
  razorpayRefundId: { type: String, default: "", maxlength: 128 },
  /** Decided by a cancellation or a dispute, so a partial amount needs no one's review. */
  planned: { type: Boolean, default: false },
  lastAttemptAt: { type: Date, default: null },
}, timestamped);
refundSchema.index({ bookingId: 1, createdAt: -1 });
refundSchema.index({ paymentId: 1 });
refundSchema.index({ razorpayPaymentId: 1 });
refundSchema.index({ razorpayRefundId: 1 }, { unique: true, partialFilterExpression: { razorpayRefundId: { $gt: "" } } });
refundSchema.index({ status: 1, lastAttemptAt: 1 });
export const RefundModel = models.Refund ?? model("Refund", refundSchema, "refunds");

const reviewSchema = new Schema({
  bookingId: { type: objectId, ref: "Booking", required: true },
  artistId: { type: objectId, ref: "User", required: true },
  clientId: { type: objectId, ref: "User", required: true },
  rating: { type: Number, required: true, min: 1, max: 5, validate: Number.isInteger },
  text: { type: String, default: "", maxlength: 1_000 },
  artistReply: { type: String, default: "", maxlength: 600 },
  /** When the reply was first posted; editing closes 24 hours later. */
  artistRepliedAt: { type: Date, default: null },
  status: { type: String, enum: ["visible", "hidden", "reported"], default: "visible" },
}, timestamped);
reviewSchema.index({ bookingId: 1 }, { unique: true });
reviewSchema.index({ artistId: 1, status: 1, createdAt: -1, _id: -1 });
export const ReviewModel = models.Review ?? model("Review", reviewSchema, "reviews");

const notificationSchema = new Schema({
  userId: { type: objectId, ref: "User", required: true },
  type: { type: String, required: true, maxlength: 60 },
  title: { type: String, required: true, maxlength: 160 },
  body: { type: String, required: true, maxlength: 1_000 },
  link: { type: String, default: "", maxlength: 2_048 },
  readAt: { type: Date, default: null },
  dedupeKey: { type: String, default: undefined, maxlength: 200 },
}, timestamped);
notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index(
  { userId: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } },
);
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60 });
export const NotificationModel = models.Notification ?? model("Notification", notificationSchema, "notifications");

const emailDeliverySchema = new Schema({
  notificationId: { type: objectId, ref: "Notification", required: true },
  status: { type: String, enum: ["pending", "sending", "sent", "skipped", "failed"], default: "pending" },
  attempts: { type: Number, min: 0, max: 2, default: 0, validate: Number.isInteger },
  lastError: { type: String, default: "", maxlength: 200 },
}, timestamped);
emailDeliverySchema.index({ notificationId: 1 }, { unique: true });
emailDeliverySchema.index({ status: 1, createdAt: 1 });
export const EmailDeliveryModel = models.EmailDelivery ?? model("EmailDelivery", emailDeliverySchema, "emailDeliveries");

/** Who has blocked whom. Never shown to the blocked person. */
const blockSchema = new Schema({
  blockerId: { type: objectId, ref: "User", required: true },
  blockedId: { type: objectId, ref: "User", required: true },
}, timestamped);
blockSchema.index({ blockerId: 1, blockedId: 1 }, { unique: true });
export const BlockModel = models.Block ?? model("Block", blockSchema, "blocks");

/** Reports filed by one person on one IST day. Counted atomically to enforce the daily limit. */
const reportQuotaSchema = new Schema({
  userId: { type: objectId, ref: "User", required: true },
  day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  count: { type: Number, required: true, min: 0, default: 0, validate: Number.isInteger },
}, timestamped);
reportQuotaSchema.index({ userId: 1, day: 1 }, { unique: true });
reportQuotaSchema.index({ createdAt: 1 }, { expireAfterSeconds: 3 * 24 * 60 * 60 });
export const ReportQuotaModel = models.ReportQuota ?? model("ReportQuota", reportQuotaSchema, "reportQuotas");

const reportSchema = new Schema({
  reporterId: { type: objectId, ref: "User", required: true },
  targetType: { type: String, required: true, maxlength: 60 },
  targetId: { type: objectId, required: true },
  reason: { type: String, required: true, maxlength: 160 },
  details: { type: String, default: "", maxlength: 2_000 },
  status: { type: String, required: true, maxlength: 40, default: "open" },
  resolvedBy: { type: objectId, ref: "User", default: null },
  /** Filed by a system check, not by the person in `reporterId`. */
  automatic: { type: Boolean, default: false },
}, timestamped);
reportSchema.index({ status: 1, createdAt: -1 });
reportSchema.index({ status: 1, _id: 1 });
reportSchema.index({ targetType: 1, targetId: 1, status: 1 });
export const ReportModel = models.Report ?? model("Report", reportSchema, "reports");

const disputeStatementSchema = new Schema({
  userId: { type: objectId, ref: "User", required: true },
  role: { type: String, enum: ["artist", "client"], required: true },
  details: { type: String, required: true, maxlength: 2_000 },
  evidence: {
    type: [new Schema({
      publicId: { type: String, required: true, maxlength: 256 },
      url: { type: String, required: true, maxlength: 2_048 },
    }, noIdStrict)],
    default: [],
  },
  at: { type: Date, required: true },
}, noIdStrict);

const disputeSchema = new Schema({
  bookingId: { type: objectId, ref: "Booking", required: true },
  openedBy: { type: objectId, ref: "User", required: true },
  reason: { type: String, required: true, maxlength: 160 },
  statements: { type: [disputeStatementSchema], default: [] },
  status: { type: String, enum: ["open", "resolved"], default: "open" },
  decision: { type: String, enum: ["release", "refund", "split"], default: undefined },
  refundPaise: { ...derivedPaiseField, default: 0 },
  artistPaise: { ...derivedPaiseField, default: 0 },
  note: { type: String, default: "", maxlength: 600 },
  resolvedBy: { type: objectId, ref: "User", default: null },
  resolvedAt: { type: Date, default: null },
}, timestamped);
disputeSchema.index({ bookingId: 1 }, { unique: true });
export const DisputeModel = models.Dispute ?? model("Dispute", disputeSchema, "disputes");

const mediaAssetSchema = new Schema({
  ownerId: { type: objectId, ref: "User", required: true },
  publicId: { type: String, required: true, trim: true, maxlength: 256 },
  purpose: {
    type: String,
    enum: ["avatar", "cover", "portfolioImage", "portfolioVideo", "portfolioAudio", "chatImage", "disputeEvidence"],
    required: true,
  },
  contextId: { type: String, trim: true, maxlength: 64, default: undefined },
  resourceType: { type: String, enum: ["image", "video"], required: true },
  bytes: { type: Number, required: true, min: 0, max: 1_000_000_000, validate: Number.isInteger },
  mime: { type: String, required: true, maxlength: 80 },
  format: { type: String, trim: true, maxlength: 20, default: undefined },
  url: { type: String, trim: true, maxlength: 2_048, default: undefined },
  durationSec: { type: Number, min: 0, max: 86_400, default: undefined },
  status: { type: String, enum: ["pending", "linked", "orphan", "deleted"], default: "pending" },
}, timestamped);
mediaAssetSchema.index({ publicId: 1 }, { unique: true });
mediaAssetSchema.index({ ownerId: 1, purpose: 1, status: 1 });
mediaAssetSchema.index({ ownerId: 1, purpose: 1, contextId: 1, status: 1 });
export const MediaAssetModel = models.MediaAsset ?? model("MediaAsset", mediaAssetSchema, "mediaAssets");

const auditLogSchema = new Schema({
  actorId: { type: objectId, ref: "User", default: null },
  action: { type: String, required: true, maxlength: 100 },
  targetType: { type: String, required: true, maxlength: 80 },
  targetId: { type: objectId, default: null },
  meta: {
    type: Schema.Types.Mixed,
    default: () => ({}),
    validate: {
      validator: (value: unknown) => isSmallJsonObject(value, 2_000),
      message: "Audit metadata must be a small JSON object.",
    },
  },
}, timestamped);
auditLogSchema.index({ actorId: 1, createdAt: -1 });
auditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 365 * 24 * 60 * 60 });
export const AuditLogModel = models.AuditLog ?? model("AuditLog", auditLogSchema, "auditLogs");

const emailLogSchema = new Schema({
  day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  count: { type: Number, required: true, min: 0, default: 0, validate: Number.isInteger },
}, timestamped);
emailLogSchema.index({ day: 1 }, { unique: true });
export const EmailLogModel = models.EmailLog ?? model("EmailLog", emailLogSchema, "emailLog");

const jobLockSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  lockedUntil: { type: Date, required: true },
  owner: { type: String, default: "", maxlength: 64 },
}, timestamped);
jobLockSchema.index({ name: 1 }, { unique: true });
jobLockSchema.index({ lockedUntil: 1 });
export const JobLockModel = models.JobLock ?? model("JobLock", jobLockSchema, "jobLocks");

/** The latest run of each job, for the staff dashboard. */
const jobRunSchema = new Schema({
  name: { type: String, required: true, maxlength: 120 },
  ranAt: { type: Date, required: true },
  summary: { type: Schema.Types.Mixed, default: () => ({}) },
}, timestamped);
jobRunSchema.index({ name: 1 }, { unique: true });
export const JobRunModel = models.JobRun ?? model("JobRun", jobRunSchema, "jobRuns");

export const SUPPORT_TICKET_CATEGORIES = ["payment", "booking", "artist_issue", "account", "bug", "other"] as const;
export const SUPPORT_TICKET_STATUSES = ["open", "in_progress", "resolved"] as const;

/** Staff reply by email to the account's address; there is no in-app ticket chat. */
const supportTicketSchema = new Schema({
  userId: { type: objectId, ref: "User", required: true },
  role: { type: String, enum: ["artist", "client"], required: true },
  subject: { type: String, required: true, trim: true, minlength: 5, maxlength: 120 },
  category: { type: String, enum: SUPPORT_TICKET_CATEGORIES, required: true },
  /** Already passed through contact masking. */
  message: { type: String, required: true, minlength: 1, maxlength: 2_000 },
  masked: { type: Boolean, default: false },
  bookingId: { type: objectId, ref: "Booking", default: undefined },
  status: { type: String, enum: SUPPORT_TICKET_STATUSES, default: "open", required: true },
}, timestamped);
supportTicketSchema.index({ status: 1, _id: 1 });
supportTicketSchema.index({ userId: 1, createdAt: -1 });
export const SupportTicketModel = models.SupportTicket ?? model("SupportTicket", supportTicketSchema, "supportTickets");

/** Tickets sent by one person on one IST day. Counted atomically to enforce the daily limit. */
const supportTicketQuotaSchema = new Schema({
  userId: { type: objectId, ref: "User", required: true },
  day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  count: { type: Number, required: true, min: 0, default: 0, validate: Number.isInteger },
}, timestamped);
supportTicketQuotaSchema.index({ userId: 1, day: 1 }, { unique: true });
supportTicketQuotaSchema.index({ createdAt: 1 }, { expireAfterSeconds: 3 * 24 * 60 * 60 });
export const SupportTicketQuotaModel = models.SupportTicketQuota ?? model("SupportTicketQuota", supportTicketQuotaSchema, "supportTicketQuotas");

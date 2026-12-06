import { getPublicArtistProfile, publicProfileInput } from "../modules/artistProfile/publicProfile";
import { listSavedArtists, listSavedArtistsInput, toggleSavedArtist, toggleSavedInput } from "../modules/saved/actions";
import { Types } from "mongoose";
import { z } from "zod";
import { ONBOARDING_CATEGORIES } from "../../../src/domain/onboardingQuestions";
import { createGigPatchSchema } from "../../../src/domain/gigPosting";
import { INQUIRY_DECLINE_REASON_KEYS } from "../../../src/domain/inquiries";
import { APPLICATION_DECLINE_REASON_KEYS } from "../../../src/domain/gigs";
import { DomainError } from "../lib/errors";
import {
  applyToGig,
  listMyApplications,
  openApplicationConversation as openClientApplicationConversation,
  setApplicationStatus as updateApplicationStatus,
  withdrawApplication,
} from "../modules/applications/actions";
import { createInquiry, listMyInquiries, listMyInquiriesAsClient, respondToInquiry } from "../modules/inquiries/actions";
import { confirmCompletion, markEventCompleted, markEventStarted, reportProblem, transitionBooking } from "../modules/bookings/actions";
import { getBooking, listMyBookings } from "../modules/bookings/queries";
import type { RazorpayGateway } from "../modules/payments/gateway";
import { createPaymentOrder } from "../modules/payments/orders";
import { getPaymentReceipt } from "../modules/payments/receipt";
import {
  acceptOffer,
  declineOffer,
  sendOffer,
  withdrawOffer,
} from "../modules/proposals/actions";
import {
  getMessages,
  listConversations,
  markRead,
  sendMessage,
} from "../modules/chat/actions";
import { acceptTerms, addRole, deleteAccount, me, setActiveRole } from "../modules/auth/actions";
import {
  completeOnboarding,
  getOnboarding,
  saveOnboardingStep,
} from "../modules/onboarding/actions";
import { getClientOnboarding, saveClientOnboarding } from "../modules/onboarding/clientOnboarding";
import {
  blockDates,
  getMyAvailability,
  getPublicAvailability,
  getPublicAvailabilityMany,
  saveAvailabilityRules,
  unblockDates,
} from "../modules/availability/actions";
import {
  getGig,
  getMyGig,
  listOpenGigs,
  listMyGigs,
  listGigApplicants,
  listSavedGigs,
  deleteClientGig,
  publishGig,
  saveClientGig,
  saveGig as saveGigForArtist,
  setClientGigStatus,
  unsaveGig,
} from "../modules/gigs/actions";
import {
  addPortfolioItem,
  addPortfolioItemInput,
  listMyPortfolio,
  removePortfolioItem,
  removePortfolioItemInput,
  reorderPortfolio,
  reorderPortfolioInput,
  setCoverItem,
  setCoverItemInput,
  updatePortfolioItem,
  updatePortfolioItemInput,
} from "../modules/portfolio/actions";
import {
  createService,
  createServiceInput,
  deleteService,
  deleteServiceInput,
  listMyServices,
  listMyServicesInput,
  toggleService,
  toggleServiceInput,
  updateService,
  updateServiceInput,
} from "../modules/services/actions";
import {
  checkArtistSlug,
  getMyArtistProfile,
  legacyProfilePatchSchema,
  getPublicArtist,
  profilePatchSchema,
  publicArtistInputSchema,
  publishArtistProfile,
  saveArtistProfile,
  slugCheckInputSchema,
  unpublishArtistProfile,
} from "../modules/artistProfile/actions";
import { getSnapshot } from "../modules/snapshot";
import {
  getDailyEmailQuota,
  listNotifications,
  markAllRead,
  markNotificationRead,
  updateNotificationPrefs,
} from "../modules/notifications";
import {
  ApplicationModel,
  ArtistProfileModel,
  BookingModel,
  BlockedDateModel,
  ConversationModel,
  GigModel,
  MediaAssetModel,
  PayoutModel,
  ServiceModel,
} from "../models/Marketplace";
import { UserModel } from "../models/User";
import { env } from "../config/env";
import type { AuthenticatedUser, MarketplaceRole } from "../middleware/auth";
import { assertOwns } from "./ownership";
import { EARNINGS_GROUPS, LINKED_ACCOUNT_STATUSES } from "../../../src/domain/payouts";
import { listPayoutQueue, listPayoutSetupRequests, markPayoutPaid, retryPayout, revealPayoutMethod } from "../modules/payouts/admin";
import { getCommissionStatement, getEarningsSummary, listEarnings } from "../modules/payouts/earnings";
import { getPayoutSettings, savePayoutMethod, setLinkedAccount, startPayoutSetup } from "../modules/payouts/methods";
import { MAX_DISPUTE_EVIDENCE } from "../../../src/domain/disputes";
import {
  getChatFlag,
  getDispute,
  getQuota,
  listChatFlags,
  listDisputes,
  listHeldArtists,
  listReports,
  resolveChatFlag,
  decideReview,
  resolveReport,
  reviewTattooProfile,
  setArtistHold,
} from "../modules/admin/actions";
import { cancelBooking, previewCancellation } from "../modules/bookings/cancel";
import { openDispute, respondToDispute } from "../modules/disputes/actions";
import { decideDispute } from "../modules/disputes/decide";
import type { MediaCloudinaryAdapter } from "../modules/media/actions";
import { REPLY_TEXT_MAX, REPORT_REASON_MAX, REVIEW_TEXT_MAX } from "../../../src/domain/reviews";
import { REPORT_TARGET_TYPES } from "../../../src/domain/safety";
import { blockConversation, blockUser, createReport } from "../modules/safety/actions";
import { dismissFirstBookingGuide, getFirstBookingGuide } from "../modules/safety/guide";
import { exportMyData, setContactPhone } from "../modules/account/actions";
import { requestDeactivation, updateSettings } from "../modules/account/settings";
import { createSupportTicket, listSupportTickets, setSupportTicketStatus, supportTicketInput } from "../modules/support/actions";
import { SUPPORT_TICKET_STATUSES } from "../models/Marketplace";
import { getArtistDashboard, getClientDashboard } from "../modules/dashboard/actions";
import { getSearchFacets, searchArtists, searchArtistsInput } from "../modules/search/artistSearch";
import { listMyClientReviews, listMyReviews, replyToReview, reportReview, submitReview } from "../modules/reviews/actions";

export type RpcRole = MarketplaceRole | "admin" | "public";

export interface RpcContext {
  userId: string | null;
  mongoUserId: string | null;
  roles: readonly MarketplaceRole[];
  user: AuthenticatedUser | null;
  deleteClerkUser: (clerkUserId: string) => Promise<void>;
  confirmMedia: (publicId: string) => Promise<unknown>;
  paymentGateway: RazorpayGateway | null;
  mediaAdapter?: MediaCloudinaryAdapter;
  /** For actions that answer a matching `If-None-Match` with 304: the router fills it and reads the tag back. */
  conditional?: { ifNoneMatch: string | null; etag?: string };
}

export interface RpcAction {
  name: string;
  input: z.ZodType;
  roles: readonly RpcRole[];
  write: boolean;
  /** A tighter cap per user, for actions worth abusing: on top of the per-minute limits. */
  limitPerHour?: number;
  /** A cap per caller address for signed-out callers, on top of the general per-minute limit. */
  anonymousLimitPerMinute?: number;
  handler: (context: RpcContext, input: unknown) => Promise<unknown>;
}

export function defineAction<T extends z.ZodType>(definition: {
  name: string;
  roles: readonly RpcRole[];
  input: T;
  write?: boolean;
  limitPerHour?: number;
  anonymousLimitPerMinute?: number;
  handler: (context: RpcContext, input: z.output<T>) => Promise<unknown> | unknown;
}): RpcAction {
  return {
    name: definition.name,
    input: definition.input,
    roles: definition.roles,
    write: definition.write ?? false,
    limitPerHour: definition.limitPerHour,
    anonymousLimitPerMinute: definition.anonymousLimitPerMinute,
    handler: async (context, input) => definition.handler(context, definition.input.parse(input)),
  };
}

const text = (max: number) => z.string().trim().max(max);
const requiredText = (max: number) => z.string().trim().min(1).max(max);
const objectId = z.string().trim().regex(/^[a-f\d]{24}$/i, "Expected a valid resource id.");
const actionObject = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();
const bookingStatus = z.enum(["inquiry", "proposal_received", "negotiating", "offer_accepted", "awaiting_payment", "confirmed", "in_progress", "completion_pending", "completed", "cancelled", "disputed"]);
const emptyInput = actionObject({});
const roleInput = actionObject({ role: z.enum(["artist", "client"]) });
const acceptTermsInput = actionObject({
  termsVersion: requiredText(40),
  privacyVersion: requiredText(40),
  artistAgreementVersion: requiredText(40),
  clientAgreementVersion: requiredText(40),
  adultConfirmed: z.literal(true),
});
const createInquiryInput = actionObject({
  artistProfileId: objectId,
  inquiry: actionObject({
    eventTitle: requiredText(120),
    eventType: requiredText(80),
    eventDate: z.string().date(),
    eventTime: z.string().trim().max(5).regex(/^(?:|(?:[01]\d|2[0-3]):[0-5]\d)$/).default(""),
    city: requiredText(80),
    venue: text(160).default(""),
    duration: text(80).default(""),
    requirements: text(1_000).default(""),
    estimatedBudgetInr: z.number().int().min(0).max(10_000_000).nullable().default(null),
    budgetMinInr: z.number().int().min(0).max(10_000_000).nullable().default(null),
  }),
  message: requiredText(2_000),
});
const respondToInquiryInput = z.discriminatedUnion("kind", [
  actionObject({
    inquiryId: objectId,
    kind: z.literal("send_offer"),
    amountPaise: z.number().int().min(10_000).max(1_000_000_000),
    message: requiredText(2_000),
  }),
  actionObject({
    inquiryId: objectId,
    kind: z.literal("ask_question"),
    message: requiredText(2_000),
  }),
  actionObject({
    inquiryId: objectId,
    kind: z.literal("decline"),
    declineReason: z.enum(INQUIRY_DECLINE_REASON_KEYS),
    message: requiredText(2_000),
  }),
]);
const saveOnboardingStepInput = actionObject({
  step: z.number().int().min(2).max(8),
  data: z.unknown(),
});
const availabilityRangeInput = actionObject({
  from: z.string().date(),
  to: z.string().date(),
}).refine((value) => value.from <= value.to && (
  Date.parse(`${value.to}T00:00:00.000Z`) - Date.parse(`${value.from}T00:00:00.000Z`)
) / 86_400_000 <= 365, "Choose a valid date range of up to 366 days.");
const publicAvailabilityInput = actionObject({
  slug: z.string().trim().min(1).max(40),
  from: z.string().date(),
  to: z.string().date(),
}).refine((value) => value.from <= value.to && (
  Date.parse(`${value.to}T00:00:00.000Z`) - Date.parse(`${value.from}T00:00:00.000Z`)
) / 86_400_000 <= 365, "Choose a valid date range of up to 366 days.");
const publicAvailabilityManyInput = actionObject({
  slugs: z.array(z.string().trim().min(1).max(40)).min(1).max(4),
  from: z.string().date(),
  to: z.string().date(),
}).refine((value) => value.from <= value.to && (
  Date.parse(`${value.to}T00:00:00.000Z`) - Date.parse(`${value.from}T00:00:00.000Z`)
) / 86_400_000 <= 365, "Choose a valid date range of up to 366 days.");
const availabilityRulesInput = actionObject({
  weekly: z.array(actionObject({
    day: z.number().int().min(0).max(6),
    available: z.boolean(),
  })).length(7).refine((weekly) => new Set(weekly.map((item) => item.day)).size === 7, "Include each weekday exactly once."),
  leadTimeDays: z.number().int().min(0).max(365),
  maxBookingsPerDay: z.number().int().min(1).max(20),
});
const blockDatesInput = actionObject({
  dates: z.array(z.string().date()).min(1).max(62),
  reason: text(200).optional(),
}).refine((input) => new Set(input.dates).size === input.dates.length, "Dates must be unique.");
const unblockDatesInput = actionObject({
  dates: z.array(z.string().date()).min(1).max(62),
}).refine((input) => new Set(input.dates).size === input.dates.length, "Dates must be unique.");

const noExtraRecord = z.record(z.string().trim().min(1).max(80), z.unknown()).refine(
  (value) => Object.keys(value).length <= 50 && JSON.stringify(value).length <= 50_000,
  "Input is too large.",
);

/** Shown to other people, so it can't point at a server of the user's choosing. */
function isHostedAvatarUrl(value: string): boolean {
  if (!value) return true;
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password) return false;
  if (url.hostname === "img.clerk.com") return true;
  return url.hostname === "res.cloudinary.com"
    && (!env.CLOUDINARY_CLOUD_NAME || url.pathname.startsWith(`/${env.CLOUDINARY_CLOUD_NAME}/`));
}

const accountPatchInput = actionObject({
  name: requiredText(120).optional(),
  city: text(80).optional(),
  avatarUrl: text(2_048).refine(isHostedAvatarUrl, "Choose an image uploaded to Cultgig.").optional(),
}).refine((value) => Object.keys(value).length > 0, "Provide at least one account field.");

const sendMessageInput = actionObject({
  conversationId: objectId,
  body: text(1_000),
  attachmentIds: z.array(requiredText(256)).max(3).default([]),
}).refine(
  (input) => input.body.length > 0 || input.attachmentIds.length > 0,
  "Write a message or attach an image.",
).refine(
  (input) => new Set(input.attachmentIds).size === input.attachmentIds.length,
  "An image can only be attached once per message.",
);
const getMessagesInput = actionObject({
  conversationId: objectId,
  afterCursor: objectId.optional(),
  limit: z.number().int().min(1).max(50).default(50),
});

const saveGigInput = actionObject({
  gigId: objectId.optional(),
  patch: createGigPatchSchema(new Date(), true),
});

const applicationInput = actionObject({
  gigId: objectId,
  coverNote: text(2_000),
  quotePaise: z.number(),
  serviceId: objectId.optional(),
});
const applicationStatus = z.enum(["submitted", "shortlisted", "in_negotiation", "accepted", "declined", "withdrawn"]);

const proposalDraftInput = actionObject({
  amountPaise: z.number().int().min(100).max(1_000_000_000),
  eventDate: text(40),
  duration: text(160),
  deliverables: text(2_000),
  inclusions: z.array(text(200)).max(50),
  exclusions: z.array(text(200)).max(50),
  travelNotes: text(1_000),
  cancellationTerms: text(2_000),
  validUntil: text(40),
  message: z.string().max(2_000).optional(),
  validityHours: z.union([z.literal(24), z.literal(48), z.literal(72)]).optional(),
});
const sendOfferInput = actionObject({
  conversationId: objectId,
  amountPaise: z.number().int().min(100).max(1_000_000_000),
  message: z.string().max(2_000),
  validityHours: z.union([z.literal(24), z.literal(48), z.literal(72)]),
});
const offerResponseInput = actionObject({
  offerId: objectId,
  version: z.number().int().positive(),
});

function requireUser(context: RpcContext): AuthenticatedUser {
  if (!context.user) throw new DomainError("unauthenticated", "Sign in to continue.");
  return context.user;
}

function notFound(): never {
  throw new DomainError("not_found", "The requested resource could not be found.");
}

async function ownedProfile(user: AuthenticatedUser) {
  const profile = await ArtistProfileModel.findOne({ userId: new Types.ObjectId(user.id) }).lean().exec();
  if (!profile) notFound();
  assertOwns({ ownerUserId: profile.userId }, user);
  return profile;
}

async function assertOwnsProfile(profileId: string, user: AuthenticatedUser) {
  const profile = await ArtistProfileModel.findById(profileId).lean().exec();
  if (!profile) notFound();
  assertOwns({ ownerUserId: profile.userId }, user);
  return profile;
}

async function assertOwnsService(serviceId: string, user: AuthenticatedUser) {
  const service = await ServiceModel.findById(serviceId).lean().exec();
  if (!service) notFound();
  const profile = await ArtistProfileModel.findById(service.artistId).lean().exec();
  if (!profile) notFound();
  assertOwns({ ownerUserId: profile.userId }, user);
}

async function assertOwnsGig(gigId: string, user: AuthenticatedUser) {
  const gig = await GigModel.findById(gigId).lean().exec();
  if (!gig) notFound();
  assertOwns({ ownerUserId: gig.clientId }, user);
}

async function assertOwnsApplication(applicationId: string, user: AuthenticatedUser) {
  const application = await ApplicationModel.findById(applicationId).lean().exec();
  if (!application) notFound();
  const [profile, gig] = await Promise.all([
    ArtistProfileModel.findById(application.artistId).lean().exec(),
    GigModel.findById(application.gigId).lean().exec(),
  ]);
  if (!profile || !gig) notFound();
  assertOwns({ ownerUserIds: [profile.userId, gig.clientId] }, user);
}

async function assertOwnsBooking(bookingId: string, user: AuthenticatedUser, clientOnly = false) {
  const booking = await BookingModel.findById(bookingId).lean().exec();
  if (!booking) notFound();
  assertOwns({
    ownerUserIds: clientOnly ? [booking.clientId] : [booking.clientId, booking.artistId],
  }, user);
}

async function assertOwnsConversation(conversationId: string, user: AuthenticatedUser) {
  const conversation = await ConversationModel.findById(conversationId).lean().exec();
  if (!conversation) notFound();
  assertOwns({ ownerUserIds: conversation.participants }, user);
  return conversation;
  return conversation;
}

async function assertOwnsPayout(payoutId: string, user: AuthenticatedUser) {
  const payout = await PayoutModel.findById(payoutId).lean().exec();
  if (!payout) notFound();
  assertOwns({ ownerUserId: payout.artistId }, user);
  return payout;
}

async function unavailable(): Promise<never> {
  throw new DomainError("not_configured", "This marketplace action is not available yet.");
}

const actions = [
  defineAction({
    name: "cancelMedia",
    roles: ["artist", "client"],
    input: actionObject({ publicId: requiredText(256) }),
    async handler(context, input) {
      const user = requireUser(context);
      const asset = await MediaAssetModel.findOne({
        ownerId: new Types.ObjectId(user.id),
        publicId: input.publicId,
      }).exec();
      if (!asset) notFound();
      if (asset.status === "pending") {
        asset.status = "orphan";
        await asset.save();
        return { cancelled: true };
      }
      return { cancelled: false };
    },
    write: true,
  }),
  defineAction({
    name: "confirmMedia",
    roles: ["artist", "client"],
    input: actionObject({ publicId: requiredText(256) }),
    async handler(context, input) {
      requireUser(context);
      return context.confirmMedia(input.publicId);
    },
    write: true,
  }),
  defineAction({
    name: "snapshot",
    roles: ["public"],
    input: actionObject({
      role: z.enum(["artist", "client"]).optional(),
      sinceVersion: z.string().datetime().optional(),
      cursor: actionObject({
        gigs: actionObject({ createdAt: z.string().datetime(), id: objectId }).optional(),
        applications: actionObject({ createdAt: z.string().datetime(), id: objectId }).optional(),
        bookings: actionObject({ createdAt: z.string().datetime(), id: objectId }).optional(),
      }).optional(),
    }),
    async handler(context, input) {
      if (input.role && (!context.user || !context.roles.includes(input.role))) {
        throw new DomainError("forbidden", "You can only request a snapshot for a role on your account.");
      }
      return getSnapshot(context.userId, {
        role: input.role ?? context.user?.roles[0],
        sinceVersion: input.sinceVersion,
        cursor: input.cursor,
      });
    },
  }),
  defineAction({
    name: "getSessionUser",
    roles: ["public"],
    input: emptyInput,
    async handler(context) {
      return context.user ? me(context.user) : null;
    },
  }),
  defineAction({
    name: "me",
    roles: [],
    input: emptyInput,
    async handler(context) {
      return me(requireUser(context));
    },
  }),
  defineAction({
    name: "addRole",
    roles: [],
    input: roleInput,
    async handler(context, input) {
      return addRole(requireUser(context), input.role);
    },
    write: true,
  }),
  defineAction({
    name: "setActiveRole",
    roles: [],
    input: roleInput,
    async handler(context, input) {
      return setActiveRole(requireUser(context), input.role);
    },
    write: true,
  }),
  defineAction({
    name: "acceptTerms",
    roles: [],
    input: acceptTermsInput,
    async handler(context, input) {
      return acceptTerms(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "deleteAccount",
    limitPerHour: 5,
    roles: [],
    input: emptyInput,
    async handler(context) {
      return deleteAccount(requireUser(context), context.deleteClerkUser);
    },
    write: true,
  }),
  defineAction({
    name: "getPublicArtist",
    roles: ["public"],
    input: publicArtistInputSchema,
    async handler(context, input) {
      return getPublicArtist(context.user, input);
    },
  }),
  defineAction({
    name: "searchArtists",
    roles: ["public"],
    input: searchArtistsInput,
    anonymousLimitPerMinute: 60,
    async handler(_context, input) {
      return searchArtists(input);
    },
  }),
  defineAction({
    name: "getSearchFacets",
    roles: ["public"],
    input: actionObject({
      category: z.enum(ONBOARDING_CATEGORIES).optional(),
      city: text(80).optional(),
    }),
    anonymousLimitPerMinute: 30,
    async handler(_context, input) {
      return getSearchFacets(input);
    },
  }),
  defineAction({
    name: "getPublicArtistProfile",
    roles: ["public"],
    input: publicProfileInput,
    anonymousLimitPerMinute: 60,
    async handler(context, input) {
      return getPublicArtistProfile(input, context.conditional);
    },
  }),
  defineAction({
    name: "listOpenGigs",
    roles: ["artist"],
    input: actionObject({
      q: text(120).optional(),
      category: z.enum(ONBOARDING_CATEGORIES).optional(),
      city: text(80).optional(),
      from: z.string().date().optional(),
      to: z.string().date().optional(),
      minimumBudgetPaise: z.number().int().min(0).max(1_000_000_000).optional(),
      sort: z.enum(["best_match", "newest", "closing_soon", "highest_budget"]).optional(),
      includeApplied: z.boolean().default(false),
      cursor: z.string().max(512).optional(),
    }).refine((input) => !input.from || !input.to || input.from <= input.to, "The start date must be on or before the end date."),
    async handler(context, input) {
      return listOpenGigs(requireUser(context), input);
    },
  }),
  defineAction({
    name: "getGig",
    roles: ["artist"],
    input: actionObject({ gigId: objectId }),
    async handler(context, input) {
      return getGig(requireUser(context), input.gigId);
    },
  }),
  defineAction({
    name: "listMyGigs",
    roles: ["client"],
    input: actionObject({
      status: z.enum(["draft", "open", "paused", "filled", "closed"]).optional(),
      cursor: z.string().max(200).optional(),
    }),
    async handler(context, input) {
      return listMyGigs(requireUser(context), input);
    },
  }),
  defineAction({
    name: "getMyGig",
    roles: ["client"],
    input: actionObject({ gigId: objectId }),
    async handler(context, input) {
      return getMyGig(requireUser(context), input.gigId);
    },
  }),
  defineAction({
    name: "listGigApplicants",
    roles: ["client"],
    input: actionObject({
      gigId: objectId,
      status: applicationStatus.optional(),
      sort: z.enum(["best_match", "lowest_quote", "highest_rating", "newest"]).optional(),
      cursor: z.string().max(200).optional(),
    }),
    async handler(context, input) {
      return listGigApplicants(requireUser(context), input);
    },
  }),
  defineAction({
    name: "saveOpenGig",
    roles: ["artist"],
    input: actionObject({ gigId: objectId }),
    async handler(context, input) {
      return saveGigForArtist(requireUser(context), input.gigId);
    },
    write: true,
  }),
  defineAction({
    name: "unsaveGig",
    roles: ["artist"],
    input: actionObject({ gigId: objectId }),
    async handler(context, input) {
      return unsaveGig(requireUser(context), input.gigId);
    },
    write: true,
  }),
  defineAction({
    name: "listSavedGigs",
    roles: ["artist"],
    input: emptyInput,
    async handler(context) {
      return listSavedGigs(requireUser(context));
    },
  }),
  defineAction({
    name: "getArtistProfile",
    roles: ["artist"],
    input: actionObject({ profileId: objectId }),
    async handler(context, input) {
      const user = requireUser(context);
      const profile = await assertOwnsProfile(input.profileId, user);
      return profile;
    },
  }),
  defineAction({
    name: "getService",
    roles: ["artist"],
    input: actionObject({ serviceId: objectId }),
    async handler(context, input) {
      const user = requireUser(context);
      await assertOwnsService(input.serviceId, user);
      return ServiceModel.findById(input.serviceId).lean().exec();
    },
  }),
  defineAction({
    name: "getApplication",
    roles: ["artist", "client"],
    input: actionObject({ applicationId: objectId }),
    async handler(context, input) {
      const user = requireUser(context);
      await assertOwnsApplication(input.applicationId, user);
      return ApplicationModel.findById(input.applicationId)
        .select("gigId artistId coverNote quotePaise serviceId status createdAt updatedAt")
        .lean().exec();
    },
  }),
  defineAction({
    name: "listMyBookings",
    roles: ["artist", "client"],
    input: actionObject({
      status: z.union([bookingStatus, z.array(bookingStatus).min(1).max(11)]).optional(),
      role: z.enum(["artist", "client"]).optional(),
      month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
      cursor: z.string().max(60).optional(),
    }),
    async handler(context, input) {
      return listMyBookings(requireUser(context), input);
    },
  }),
  defineAction({
    name: "getBooking",
    roles: ["artist", "client"],
    input: actionObject({ id: objectId }),
    async handler(context, input) {
      return getBooking(requireUser(context), input.id);
    },
  }),
  defineAction({
    name: "markEventStarted",
    roles: ["artist"],
    input: actionObject({ id: objectId }),
    async handler(context, input) {
      return markEventStarted(requireUser(context), input.id);
    },
    write: true,
  }),
  defineAction({
    name: "markEventCompleted",
    roles: ["artist"],
    input: actionObject({ id: objectId }),
    async handler(context, input) {
      return markEventCompleted(requireUser(context), input.id);
    },
    write: true,
  }),
  defineAction({
    name: "reportProblem",
    roles: ["artist", "client"],
    input: actionObject({ id: objectId, reason: requiredText(500) }),
    async handler(context, input) {
      return reportProblem(requireUser(context), input.id, input.reason);
    },
    write: true,
  }),
  defineAction({
    name: "cancelBooking",
    roles: ["artist", "client"],
    input: actionObject({ bookingId: objectId, reason: text(500) }),
    async handler(context, input) {
      return cancelBooking(requireUser(context), input.bookingId, input.reason, { gateway: context.paymentGateway });
    },
    write: true,
  }),
  defineAction({
    name: "previewCancellation",
    roles: ["client"],
    input: actionObject({ bookingId: objectId }),
    async handler(context, input) {
      return previewCancellation(requireUser(context), input.bookingId);
    },
  }),
  defineAction({
    name: "openDispute",
    roles: ["artist", "client"],
    input: actionObject({
      bookingId: objectId,
      reason: requiredText(160),
      details: requiredText(2_000),
      evidenceIds: z.array(requiredText(256)).max(MAX_DISPUTE_EVIDENCE).default([]),
    }),
    async handler(context, input) {
      return openDispute(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "respondToDispute",
    roles: ["artist", "client"],
    input: actionObject({
      bookingId: objectId,
      details: requiredText(2_000),
      evidenceIds: z.array(requiredText(256)).max(MAX_DISPUTE_EVIDENCE).default([]),
    }),
    async handler(context, input) {
      return respondToDispute(requireUser(context), input);
    },
    write: true,
  }),
  // Staff area. Every one is admin-only, and every write leaves an audit record.
  defineAction({
    name: "adminListDisputes",
    roles: ["admin"],
    input: actionObject({ after: objectId.optional() }),
    async handler(context, input) {
      requireUser(context);
      return listDisputes(input.after);
    },
  }),
  defineAction({
    name: "adminGetDispute",
    roles: ["admin"],
    input: actionObject({ bookingId: objectId }),
    async handler(context, input) {
      return getDispute(requireUser(context), input.bookingId);
    },
  }),
  defineAction({
    name: "adminDecideDispute",
    roles: ["admin"],
    input: z.discriminatedUnion("outcome", [
      actionObject({ outcome: z.literal("release"), bookingId: objectId, note: text(600), acceptLoss: z.boolean().optional() }),
      actionObject({ outcome: z.literal("refund"), bookingId: objectId, note: text(600), acceptLoss: z.boolean().optional() }),
      actionObject({
        outcome: z.literal("split"),
        bookingId: objectId,
        note: text(600),
        acceptLoss: z.boolean().optional(),
        refundPaise: z.number().int(),
        artistPaise: z.number().int(),
      }),
    ]),
    async handler(context, input) {
      return decideDispute(requireUser(context), input, { gateway: context.paymentGateway });
    },
    write: true,
  }),
  defineAction({
    name: "adminListReports",
    roles: ["admin"],
    input: actionObject({ queue: z.enum(["reports", "tattoo"]), after: objectId.optional() }),
    async handler(context, input) {
      requireUser(context);
      return listReports(input.queue, input.after);
    },
  }),
  defineAction({
    name: "adminResolveReport",
    roles: ["admin"],
    input: actionObject({ reportId: objectId }),
    async handler(context, input) {
      return resolveReport(requireUser(context), input.reportId);
    },
    write: true,
  }),
  defineAction({
    name: "adminDecideReview",
    roles: ["admin"],
    input: actionObject({ reportId: objectId, hide: z.boolean() }),
    async handler(context, input) {
      return decideReview(requireUser(context), input.reportId, input.hide);
    },
    write: true,
  }),
  defineAction({
    name: "adminReviewTattooProfile",
    roles: ["admin"],
    input: actionObject({ reportId: objectId, approve: z.boolean() }),
    async handler(context, input) {
      return reviewTattooProfile(requireUser(context), input.reportId, input.approve);
    },
    write: true,
  }),
  defineAction({
    name: "adminListChatFlags",
    roles: ["admin"],
    input: actionObject({ after: objectId.optional() }),
    async handler(context, input) {
      requireUser(context);
      return listChatFlags(input.after);
    },
  }),
  defineAction({
    name: "adminGetChatFlag",
    roles: ["admin"],
    input: actionObject({ flagId: objectId }),
    async handler(context, input) {
      return getChatFlag(requireUser(context), input.flagId);
    },
  }),
  defineAction({
    name: "adminResolveChatFlag",
    roles: ["admin"],
    input: actionObject({ flagId: objectId }),
    async handler(context, input) {
      return resolveChatFlag(requireUser(context), input.flagId);
    },
    write: true,
  }),
  defineAction({
    name: "adminListHeldArtists",
    roles: ["admin"],
    input: actionObject({ after: objectId.optional() }),
    async handler(context, input) {
      requireUser(context);
      return listHeldArtists(input.after);
    },
  }),
  defineAction({
    name: "adminSetArtistHold",
    roles: ["admin"],
    input: actionObject({ artistUserId: objectId, action: z.enum(["suspend", "restore"]) }),
    async handler(context, input) {
      return setArtistHold(requireUser(context), input.artistUserId, input.action);
    },
    write: true,
  }),
  defineAction({
    name: "adminGetQuota",
    roles: ["admin"],
    input: emptyInput,
    async handler(context) {
      requireUser(context);
      return getQuota(context.mediaAdapter);
    },
  }),
  defineAction({
    name: "getPayout",
    roles: ["artist"],
    input: actionObject({ payoutId: objectId }),
    async handler(context, input) {
      const payout = await assertOwnsPayout(input.payoutId, requireUser(context));
      return {
        id: String(payout._id),
        amountPaise: payout.amountPaise,
        mode: payout.mode,
        status: payout.status,
        paidAt: payout.paidAt,
        releaseAfter: payout.releaseAfter,
      };
    },
  }),
  defineAction({
    name: "getEarningsSummary",
    roles: ["artist"],
    input: emptyInput,
    async handler(context) {
      return getEarningsSummary(requireUser(context));
    },
  }),
  defineAction({
    name: "listEarnings",
    roles: ["artist"],
    input: actionObject({
      group: z.enum(EARNINGS_GROUPS).optional(),
      from: z.string().date().optional(),
      to: z.string().date().optional(),
      cursor: z.string().max(64).optional(),
    }),
    async handler(context, input) {
      return listEarnings(requireUser(context), input);
    },
  }),
  defineAction({
    name: "getCommissionStatement",
    roles: ["artist"],
    input: actionObject({ bookingId: objectId }),
    async handler(context, input) {
      return getCommissionStatement(requireUser(context), input.bookingId);
    },
  }),
  defineAction({
    name: "getPayoutSettings",
    roles: ["artist"],
    input: emptyInput,
    async handler(context) {
      return getPayoutSettings(requireUser(context));
    },
  }),
  defineAction({
    name: "savePayoutMethod",
    limitPerHour: 10,
    roles: ["artist"],
    input: actionObject({
      method: z.discriminatedUnion("kind", [
        actionObject({ kind: z.literal("upi"), upiId: requiredText(120) }),
        actionObject({ kind: z.literal("bank"), accountHolder: requiredText(120), accountNumber: requiredText(32), ifsc: requiredText(16) }),
      ]),
    }),
    async handler(context, input) {
      return savePayoutMethod(requireUser(context), input.method);
    },
    write: true,
  }),
  defineAction({
    name: "startPayoutSetup",
    roles: ["artist"],
    input: emptyInput,
    async handler(context) {
      return startPayoutSetup(requireUser(context));
    },
    write: true,
  }),
  // The admin payout queue; its screen comes with the admin area.
  defineAction({
    name: "listPayoutQueue",
    roles: ["admin"],
    input: actionObject({ status: z.enum(["pending_manual", "failed"]).default("pending_manual"), after: objectId.optional() }),
    async handler(context, input) {
      requireUser(context);
      return listPayoutQueue(input);
    },
  }),
  defineAction({
    name: "revealPayoutMethod",
    limitPerHour: 30,
    roles: ["admin"],
    input: actionObject({ payoutId: objectId }),
    async handler(context, input) {
      return revealPayoutMethod(requireUser(context), input.payoutId);
    },
    write: true,
  }),
  defineAction({
    name: "markPayoutPaid",
    roles: ["admin"],
    input: actionObject({ payoutId: objectId, utr: requiredText(64) }),
    async handler(context, input) {
      return markPayoutPaid(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "retryPayout",
    roles: ["admin"],
    input: actionObject({ payoutId: objectId }),
    async handler(context, input) {
      return retryPayout(requireUser(context), input.payoutId);
    },
    write: true,
  }),
  defineAction({
    name: "listPayoutSetupRequests",
    roles: ["admin"],
    input: emptyInput,
    async handler(context) {
      requireUser(context);
      return listPayoutSetupRequests();
    },
  }),
  defineAction({
    name: "setLinkedAccount",
    roles: ["admin"],
    input: actionObject({
      artistUserId: objectId,
      accountId: z.string().trim().regex(/^acc_[A-Za-z0-9]{6,40}$/).optional(),
      status: z.enum(LINKED_ACCOUNT_STATUSES),
    }),
    async handler(context, input) {
      return setLinkedAccount(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "getConversationMessages",
    roles: ["artist", "client"],
    input: actionObject({ conversationId: objectId }),
    async handler(context, input) {
      return (await getMessages(requireUser(context), { conversationId: input.conversationId })).items;
    },
  }),
  defineAction({
    name: "updateAccount",
    roles: [],
    input: accountPatchInput,
    async handler(context, input) {
      const user = requireUser(context);
      const update: Record<string, string> = {};
      if (input.name !== undefined) update.name = input.name;
      if (input.city !== undefined) update.city = input.city;
      if (input.avatarUrl !== undefined) update.avatarUrl = input.avatarUrl;
      const updated = await UserModel.findOneAndUpdate(
        { _id: new Types.ObjectId(user.id), status: "active" },
        { $set: update },
        { returnDocument: "after", runValidators: true },
      ).select("_id").lean().exec();
      if (!updated) throw new DomainError("not_found", "Account not found.");
      return { updated: true };
    },
    write: true,
  }),
  defineAction({
    name: "setContactPhone",
    limitPerHour: 10,
    roles: [],
    input: actionObject({ phone: text(32).optional() }),
    async handler(context, input) {
      return setContactPhone(requireUser(context), input.phone);
    },
    write: true,
  }),
  defineAction({
    name: "exportMyData",
    limitPerHour: 5,
    roles: [],
    input: emptyInput,
    async handler(context) {
      return exportMyData(requireUser(context));
    },
    // Heavy, so it counts against the tighter write limit.
    write: true,
  }),
  defineAction({
    name: "getArtistDashboard",
    roles: ["artist"],
    input: emptyInput,
    async handler(context) {
      return getArtistDashboard(requireUser(context));
    },
  }),
  defineAction({
    name: "getClientDashboard",
    roles: ["client"],
    input: emptyInput,
    async handler(context) {
      return getClientDashboard(requireUser(context));
    },
  }),
  defineAction({
    name: "updateSettings",
    roles: [],
    // Validated by the strict `settingsPatchSchema` inside the handler, so an unknown key is refused.
    input: actionObject({ patch: noExtraRecord }),
    async handler(context, input) {
      return updateSettings(requireUser(context), input.patch);
    },
    write: true,
  }),
  defineAction({
    name: "requestDeactivation",
    roles: [],
    limitPerHour: 5,
    input: emptyInput,
    async handler(context) {
      return requestDeactivation(requireUser(context));
    },
    write: true,
  }),
  defineAction({
    name: "saveArtistOnboarding",
    roles: ["artist"],
    input: actionObject({ input: noExtraRecord, complete: z.boolean() }),
    handler: unavailable,
    write: true,
  }),
  defineAction({
    name: "getOnboarding",
    roles: ["artist"],
    input: emptyInput,
    handler(context) {
      return getOnboarding(requireUser(context));
    },
  }),
  defineAction({
    name: "saveOnboardingStep",
    roles: ["artist"],
    input: saveOnboardingStepInput,
    handler(context, input) {
      return saveOnboardingStep(requireUser(context), input.step, input.data);
    },
    write: true,
  }),
  defineAction({
    name: "completeOnboarding",
    roles: ["artist"],
    input: emptyInput,
    handler(context) {
      return completeOnboarding(requireUser(context));
    },
    write: true,
  }),
  defineAction({
    name: "publishProfile",
    roles: ["artist"],
    input: emptyInput,
    handler(context) {
      return publishArtistProfile(requireUser(context));
    },
    write: true,
  }),
  defineAction({
    name: "unpublishProfile",
    roles: ["artist"],
    input: emptyInput,
    handler(context) {
      return unpublishArtistProfile(requireUser(context));
    },
    write: true,
  }),
  defineAction({
    name: "getMyArtistProfile",
    roles: ["artist"],
    input: emptyInput,
    handler(context) {
      return getMyArtistProfile(requireUser(context));
    },
  }),
  defineAction({
    name: "checkSlug",
    roles: ["artist"],
    input: slugCheckInputSchema,
    handler(context, input) {
      return checkArtistSlug(requireUser(context), input);
    },
  }),
  defineAction({
    name: "saveArtistProfile",
    roles: ["artist"],
    input: profilePatchSchema,
    handler(context, input) {
      return saveArtistProfile(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "saveClientOnboarding",
    roles: ["client"],
    input: actionObject({ input: noExtraRecord, complete: z.boolean() }),
    handler(context, input) {
      return saveClientOnboarding(requireUser(context), input.input, input.complete);
    },
    write: true,
  }),
  defineAction({
    name: "getClientOnboarding",
    roles: ["client"],
    input: emptyInput,
    handler(context) {
      return getClientOnboarding(requireUser(context));
    },
  }),
  defineAction({
    name: "updateArtistProfile",
    roles: ["artist"],
    input: legacyProfilePatchSchema,
    async handler(context, input) {
      return saveArtistProfile(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "listMyServices",
    roles: ["artist"],
    input: listMyServicesInput,
    handler(context) {
      return listMyServices(requireUser(context));
    },
  }),
  defineAction({
    name: "createService",
    roles: ["artist"],
    input: createServiceInput,
    handler(context, input) {
      return createService(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "updateService",
    roles: ["artist"],
    input: updateServiceInput,
    handler(context, input) {
      return updateService(requireUser(context), input.serviceId, input.patch);
    },
    write: true,
  }),
  defineAction({
    name: "toggleService",
    roles: ["artist"],
    input: toggleServiceInput,
    handler(context, input) {
      return toggleService(requireUser(context), input.serviceId, input.isActive);
    },
    write: true,
  }),
  defineAction({
    name: "deleteService",
    roles: ["artist"],
    input: deleteServiceInput,
    handler(context, input) {
      return deleteService(requireUser(context), input.serviceId);
    },
    write: true,
  }),
  defineAction({
    name: "listMyPortfolio",
    roles: ["artist"],
    input: emptyInput,
    handler(context) {
      return listMyPortfolio(requireUser(context));
    },
  }),
  defineAction({
    name: "addPortfolioItem",
    roles: ["artist"],
    input: addPortfolioItemInput,
    handler(context, input) {
      return addPortfolioItem(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "updatePortfolioItem",
    roles: ["artist"],
    input: updatePortfolioItemInput,
    handler(context, input) {
      return updatePortfolioItem(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "removePortfolioItem",
    roles: ["artist"],
    input: removePortfolioItemInput,
    handler(context, input) {
      return removePortfolioItem(requireUser(context), input.itemId);
    },
    write: true,
  }),
  defineAction({
    name: "reorderPortfolio",
    roles: ["artist"],
    input: reorderPortfolioInput,
    handler(context, input) {
      return reorderPortfolio(requireUser(context), input.orderedIds);
    },
    write: true,
  }),
  defineAction({
    name: "setCoverItem",
    roles: ["artist"],
    input: setCoverItemInput,
    handler(context, input) {
      return setCoverItem(requireUser(context), input.itemId);
    },
    write: true,
  }),
  defineAction({
    name: "getMyAvailability",
    roles: ["artist"],
    input: availabilityRangeInput,
    handler(context, input) {
      return getMyAvailability(requireUser(context), input);
    },
  }),
  defineAction({
    name: "saveAvailabilityRules",
    roles: ["artist"],
    input: availabilityRulesInput,
    handler(context, input) {
      return saveAvailabilityRules(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "blockDates",
    roles: ["artist"],
    input: blockDatesInput,
    handler(context, input) {
      return blockDates(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "unblockDates",
    roles: ["artist"],
    input: unblockDatesInput,
    handler(context, input) {
      return unblockDates(requireUser(context), input.dates);
    },
    write: true,
  }),
  defineAction({
    name: "getPublicAvailability",
    roles: ["public"],
    input: publicAvailabilityInput,
    handler(_context, input) {
      return getPublicAvailability(input.slug, input);
    },
  }),
  defineAction({
    name: "getPublicAvailabilityMany",
    roles: ["public"],
    input: publicAvailabilityManyInput,
    anonymousLimitPerMinute: 30,
    async handler(_context, input) {
      const answers = await getPublicAvailabilityMany(input.slugs, input);
      return { results: [...answers].map(([slug, value]) => ({ slug, dates: value.dates })) };
    },
  }),
  defineAction({
    name: "setUnavailableDates",
    roles: ["artist"],
    input: actionObject({ dates: z.array(z.string().date()).max(366) }),
    async handler(context) {
      await ownedProfile(requireUser(context));
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "toggleSavedArtist",
    roles: ["client"],
    input: toggleSavedInput,
    limitPerHour: 240,
    async handler(context, input) {
      return toggleSavedArtist(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "listSavedArtists",
    roles: ["client"],
    input: listSavedArtistsInput,
    async handler(context, input) {
      return listSavedArtists(requireUser(context), input);
    },
  }),
  defineAction({
    name: "saveGig",
    roles: ["client"],
    input: saveGigInput,
    async handler(context, input) {
      return saveClientGig(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "publishGig",
    roles: ["client"],
    input: actionObject({ gigId: objectId }),
    async handler(context, input) {
      return publishGig(requireUser(context), input.gigId);
    },
    write: true,
  }),
  defineAction({
    name: "setGigStatus",
    roles: ["client"],
    input: actionObject({ gigId: objectId, status: z.enum(["paused", "open", "closed"]) }),
    async handler(context, input) {
      return setClientGigStatus(requireUser(context), input.gigId, input.status);
    },
    write: true,
  }),
  defineAction({
    name: "deleteGig",
    roles: ["client"],
    input: actionObject({ gigId: objectId }),
    async handler(context, input) {
      return deleteClientGig(requireUser(context), input.gigId);
    },
    write: true,
  }),
  defineAction({
    name: "applyToGig",
    roles: ["artist"],
    input: applicationInput,
    handler(context, input) {
      return applyToGig(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "withdrawApplication",
    roles: ["artist"],
    input: actionObject({ applicationId: objectId }),
    handler(context, input) {
      return withdrawApplication(requireUser(context), input.applicationId);
    },
    write: true,
  }),
  defineAction({
    name: "listMyApplications",
    roles: ["artist"],
    input: actionObject({ status: applicationStatus.optional(), cursor: z.string().max(200).optional() }),
    handler(context, input) {
      return listMyApplications(requireUser(context), input);
    },
  }),
  defineAction({
    name: "setApplicationStatus",
    roles: ["client"],
    input: actionObject({
      applicationId: objectId,
      status: z.enum(["shortlisted", "declined"]),
      reason: z.enum(APPLICATION_DECLINE_REASON_KEYS).optional(),
    }).superRefine((input, context) => {
      if (input.status === "declined" && !input.reason) {
        context.addIssue({ code: "custom", path: ["reason"], message: "Choose a reason before declining." });
      }
    }),
    async handler(context, input) {
      return updateApplicationStatus(requireUser(context), input.applicationId, input.status, input.reason);
    },
    write: true,
  }),
  defineAction({
    name: "openApplicationConversation",
    roles: ["client"],
    input: actionObject({ applicationId: objectId }),
    async handler(context, input) {
      return openClientApplicationConversation(requireUser(context), input.applicationId);
    },
    write: true,
  }),
  defineAction({
    name: "createInquiry",
    roles: ["client"],
    input: createInquiryInput,
    async handler(context, input) {
      return createInquiry(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "listMyInquiries",
    roles: ["artist", "client"],
    // One name for both roles. `as` picks the side; without it the active role does.
    input: actionObject({ as: z.enum(["artist", "client"]).optional() }),
    async handler(context, input) {
      const user = requireUser(context);
      const side = input.as ?? (user.activeRole === "client" && user.roles.includes("client") ? "client" : user.roles.includes("artist") ? "artist" : "client");
      if (!user.roles.includes(side)) throw new DomainError("forbidden", "Your account doesn't have access to this view.");
      return side === "client" ? listMyInquiriesAsClient(user) : listMyInquiries(user);
    },
  }),
  defineAction({
    name: "respondToInquiry",
    roles: ["artist"],
    input: respondToInquiryInput,
    async handler(context, input) {
      return respondToInquiry(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "listConversations",
    roles: ["artist", "client"],
    input: emptyInput,
    async handler(context) {
      return listConversations(requireUser(context));
    },
  }),
  defineAction({
    name: "getMessages",
    roles: ["artist", "client"],
    input: getMessagesInput,
    async handler(context, input) {
      return getMessages(requireUser(context), input);
    },
  }),
  defineAction({
    name: "sendMessage",
    roles: ["artist", "client"],
    input: sendMessageInput,
    async handler(context, input) {
      return sendMessage(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "markConversationRead",
    roles: ["artist", "client"],
    input: actionObject({ conversationId: objectId }),
    async handler(context, input) {
      return markRead(requireUser(context), input.conversationId);
    },
    write: true,
  }),
  defineAction({
    name: "blockConversation",
    roles: ["artist", "client"],
    input: actionObject({ conversationId: objectId }),
    async handler(context, input) {
      return blockConversation(requireUser(context), input.conversationId);
    },
    write: true,
  }),
  defineAction({
    name: "sendOffer",
    roles: ["artist", "client"],
    input: sendOfferInput,
    async handler(context, input) {
      return sendOffer(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "acceptOffer",
    roles: ["artist", "client"],
    input: offerResponseInput,
    async handler(context, input) {
      return acceptOffer(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "declineOffer",
    roles: ["artist", "client"],
    input: actionObject({
      ...offerResponseInput.shape,
      reason: z.string().max(300).optional(),
    }),
    async handler(context, input) {
      return declineOffer(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "withdrawOffer",
    roles: ["artist", "client"],
    input: actionObject({ offerId: objectId }),
    async handler(context, input) {
      return withdrawOffer(requireUser(context), input.offerId);
    },
    write: true,
  }),
  defineAction({
    name: "sendProposal",
    roles: ["artist", "client"],
    input: actionObject({ conversationId: objectId, draft: proposalDraftInput }),
    async handler(context, input) {
      await assertOwnsConversation(input.conversationId, requireUser(context));
      return sendOffer(requireUser(context), {
        conversationId: input.conversationId,
        amountPaise: input.draft.amountPaise,
        message: input.draft.message ?? input.draft.deliverables,
        validityHours: input.draft.validityHours ?? 72,
      });
    },
    write: true,
  }),
  defineAction({
    name: "respondToProposal",
    roles: ["artist", "client"],
    input: actionObject({
      conversationId: objectId,
      proposalId: objectId,
      expectedVersion: z.number().int().positive(),
      response: z.enum(["accept", "reject"]),
    }),
    async handler(context, input) {
      await assertOwnsConversation(input.conversationId, requireUser(context));
      if (input.response === "accept") {
        return acceptOffer(requireUser(context), { offerId: input.proposalId, version: input.expectedVersion });
      }
      await declineOffer(requireUser(context), { offerId: input.proposalId, version: input.expectedVersion });
      return null;
    },
    write: true,
  }),
  defineAction({
    name: "withdrawProposal",
    roles: ["artist", "client"],
    input: actionObject({ conversationId: objectId, proposalId: objectId }),
    async handler(context, input) {
      await assertOwnsConversation(input.conversationId, requireUser(context));
      return withdrawOffer(requireUser(context), input.proposalId);
    },
    write: true,
  }),
  defineAction({
    name: "transitionBooking",
    roles: ["artist", "client"],
    input: actionObject({
      bookingId: objectId,
      to: bookingStatus,
      reason: text(500).optional(),
    }),
    async handler(context, input) {
      const user = requireUser(context);
      await assertOwnsBooking(input.bookingId, user);
      return transitionBooking(user, input.bookingId, input.to, input.reason, new Date(), context.paymentGateway);
    },
    write: true,
  }),
  defineAction({
    name: "confirmCompletion",
    roles: ["client"],
    input: actionObject({ bookingId: objectId }),
    async handler(context, input) {
      return confirmCompletion(requireUser(context), input.bookingId);
    },
    write: true,
  }),
  defineAction({
    name: "createPaymentOrder",
    roles: ["client"],
    // Strict, with no amount field: the server decides what is owed.
    input: actionObject({ bookingId: objectId }),
    async handler(context, input) {
      return createPaymentOrder(requireUser(context), input.bookingId, context.paymentGateway);
    },
    write: true,
  }),
  defineAction({
    name: "getPaymentReceipt",
    roles: ["client"],
    input: actionObject({ bookingId: objectId }),
    async handler(context, input) {
      return getPaymentReceipt(requireUser(context), input.bookingId);
    },
  }),
  defineAction({
    name: "listNotifications",
    roles: [],
    input: actionObject({ unreadOnly: z.boolean().optional(), limit: z.number().int().min(1).max(100).optional() }),
    async handler(context, input) {
      return listNotifications(requireUser(context), input);
    },
  }),
  defineAction({
    name: "markNotificationRead",
    roles: [],
    input: actionObject({ notificationId: objectId }),
    async handler(context, input) {
      return markNotificationRead(requireUser(context), input.notificationId);
    },
    write: true,
  }),
  defineAction({
    name: "markAllRead",
    roles: [],
    input: emptyInput,
    async handler(context) {
      return markAllRead(requireUser(context));
    },
    write: true,
  }),
  defineAction({
    name: "markAllNotificationsRead",
    roles: [],
    input: emptyInput,
    async handler(context) {
      return markAllRead(requireUser(context));
    },
    write: true,
  }),
  defineAction({
    name: "updateNotificationPrefs",
    roles: [],
    input: actionObject({ patch: actionObject({ eventReminderEmail: z.boolean() }) }),
    async handler(context, input) {
      return updateNotificationPrefs(requireUser(context), input.patch);
    },
    write: true,
  }),
  defineAction({
    name: "getEmailQuota",
    roles: ["admin"],
    input: emptyInput,
    async handler(context) {
      requireUser(context);
      return getDailyEmailQuota();
    },
    write: true,
  }),
  defineAction({
    name: "submitReview",
    roles: ["client"],
    input: actionObject({ bookingId: objectId, rating: z.number().int().min(1).max(5), text: text(REVIEW_TEXT_MAX) }),
    async handler(context, input) {
      const user = requireUser(context);
      await assertOwnsBooking(input.bookingId, user, true);
      return submitReview(user, input);
    },
    write: true,
  }),
  defineAction({
    name: "listMyReviews",
    roles: ["artist"],
    input: actionObject({ cursor: actionObject({ createdAt: z.string().datetime(), id: objectId }).optional() }),
    async handler(context, input) {
      return listMyReviews(requireUser(context), input.cursor);
    },
  }),
  defineAction({
    name: "listMyClientReviews",
    roles: ["client"],
    input: actionObject({ cursor: actionObject({ createdAt: z.string().datetime(), id: objectId }).optional() }),
    async handler(context, input) {
      return listMyClientReviews(requireUser(context), input.cursor);
    },
  }),
  defineAction({
    name: "replyToReview",
    roles: ["artist"],
    input: actionObject({ reviewId: objectId, text: requiredText(REPLY_TEXT_MAX) }),
    async handler(context, input) {
      return replyToReview(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "reportReview",
    roles: ["artist"],
    input: actionObject({ reviewId: objectId, reason: requiredText(REPORT_REASON_MAX) }),
    async handler(context, input) {
      return reportReview(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "report",
    roles: [],
    input: actionObject({
      targetType: z.enum(REPORT_TARGET_TYPES),
      targetId: requiredText(80),
      reason: requiredText(120),
      details: text(2_000),
    }),
    async handler(context, input) {
      return createReport(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "getFirstBookingGuide",
    roles: ["client"],
    input: emptyInput,
    async handler(context) {
      return getFirstBookingGuide(requireUser(context));
    },
  }),
  defineAction({
    name: "dismissFirstBookingGuide",
    roles: ["client"],
    input: emptyInput,
    async handler(context) {
      return dismissFirstBookingGuide(requireUser(context));
    },
    write: true,
  }),
  defineAction({
    name: "blockUser",
    roles: ["artist", "client"],
    input: actionObject({ userId: requiredText(80) }),
    async handler(context, input) {
      return blockUser(requireUser(context), input.userId);
    },
    write: true,
  }),
  defineAction({
    name: "createSupportTicket",
    roles: [],
    limitPerHour: 20,
    input: supportTicketInput,
    async handler(context, input) {
      return createSupportTicket(requireUser(context), input);
    },
    write: true,
  }),
  defineAction({
    name: "adminListSupportTickets",
    roles: ["admin"],
    input: actionObject({ status: z.enum(SUPPORT_TICKET_STATUSES).optional(), after: objectId.optional() }),
    async handler(context, input) {
      requireUser(context);
      return listSupportTickets(input.status, input.after);
    },
  }),
  defineAction({
    name: "adminSetSupportTicketStatus",
    roles: ["admin"],
    input: actionObject({ ticketId: objectId, status: z.enum(SUPPORT_TICKET_STATUSES) }),
    async handler(context, input) {
      return setSupportTicketStatus(requireUser(context), input.ticketId, input.status);
    },
    write: true,
  }),
] satisfies RpcAction[];

export const actionRegistry: Record<string, RpcAction> = Object.fromEntries(
  actions.map((action) => [action.name, action]),
);

export const explicitlyDeferred = [
  "signUp",
  "signIn",
  "signInWithGoogle",
  "completeOAuth",
  "signOut",
  "requestEmailVerification",
  "confirmEmailVerification",
  "requestPasswordReset",
  "resetPassword",
  "signInAsDemoUser",
  "confirmBookingWithoutPayment",
  // A REST route, not an RPC action: POST /payments/verify.
  "verifyPayment",
  "resetDemoData",
  "subscribe",
  // Frontend convenience adapter that calls the `saveGig` RPC action.
  "saveGigDraft",
] as const;

export function isActionAllowed(action: RpcAction, user: AuthenticatedUser | null): boolean {
  if (action.roles.includes("public")) return true;
  if (!user) return false;
  if (user.isAdmin) return true;
  if (action.roles.length === 0) return true;
  return action.roles.some((role) => role !== "public" && role !== "admin" && user.roles.includes(role));
}

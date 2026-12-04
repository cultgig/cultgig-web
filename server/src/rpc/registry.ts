import { Types } from "mongoose";
import { z } from "zod";
import {
  getPublicEventSpecialtyChips,
  getPublicSpecialtyChips,
} from "../../../src/domain/onboardingQuestions";
import { mediaUrl, cloudinaryVideoPosterUrl } from "../../../src/domain/mediaUrl";
import { env } from "../config/env";
import { DomainError } from "../lib/errors";
import { acceptTerms, addRole, deleteAccount, me, setActiveRole } from "../modules/auth/actions";
import {
  completeOnboarding,
  getOnboarding,
  publishProfile,
  saveOnboardingStep,
} from "../modules/onboarding/actions";
import { getSnapshot } from "../modules/snapshot";
import {
  ApplicationModel,
  ArtistProfileModel,
  BookingModel,
  BlockedDateModel,
  ConversationModel,
  GigModel,
  MediaAssetModel,
  MessageModel,
  NotificationModel,
  PayoutModel,
  PortfolioItemModel,
  ServiceModel,
} from "../models/Marketplace";
import { UserModel } from "../models/User";
import type { AuthenticatedUser, MarketplaceRole } from "../middleware/auth";
import { assertOwns } from "./ownership";

export type RpcRole = MarketplaceRole | "admin" | "public";

export interface RpcContext {
  userId: string | null;
  mongoUserId: string | null;
  roles: readonly MarketplaceRole[];
  user: AuthenticatedUser | null;
  deleteClerkUser: (clerkUserId: string) => Promise<void>;
  confirmMedia: (publicId: string) => Promise<unknown>;
}

export interface RpcAction {
  name: string;
  input: z.ZodType;
  roles: readonly RpcRole[];
  write: boolean;
  handler: (context: RpcContext, input: unknown) => Promise<unknown>;
}

export function defineAction<T extends z.ZodType>(definition: {
  name: string;
  roles: readonly RpcRole[];
  input: T;
  write?: boolean;
  handler: (context: RpcContext, input: z.output<T>) => Promise<unknown> | unknown;
}): RpcAction {
  return {
    name: definition.name,
    input: definition.input,
    roles: definition.roles,
    write: definition.write ?? false,
    handler: async (context, input) => definition.handler(context, definition.input.parse(input)),
  };
}

const text = (max: number) => z.string().trim().max(max);
const requiredText = (max: number) => z.string().trim().min(1).max(max);
const objectId = z.string().trim().regex(/^[a-f\d]{24}$/i, "Expected a valid resource id.");
const actionObject = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();
const emptyInput = actionObject({});
const roleInput = actionObject({ role: z.enum(["artist", "client"]) });
const acceptTermsInput = actionObject({
  termsVersion: requiredText(40),
  privacyVersion: requiredText(40),
});
const saveOnboardingStepInput = actionObject({
  step: z.number().int().min(2).max(8),
  data: z.unknown(),
});

const noExtraRecord = z.record(z.string().trim().min(1).max(80), z.unknown()).refine(
  (value) => Object.keys(value).length <= 50 && JSON.stringify(value).length <= 50_000,
  "Input is too large.",
);

const accountPatchInput = actionObject({
  displayName: text(120).optional(),
  phone: text(32).optional(),
  city: text(80).optional(),
  avatarUrl: text(2_048).optional(),
}).refine((value) => Object.keys(value).length > 0, "Provide at least one account field.");

const profilePatchInput = actionObject({
  displayName: text(120).optional(),
  tagline: text(90).optional(),
  bio: text(1_500).optional(),
  primaryCategory: text(80).optional(),
  secondaryCategories: z.array(text(80)).max(3).optional(),
  city: text(80).optional(),
  state: text(80).optional(),
  serviceCities: z.array(text(80)).max(100).optional(),
  travel: z.enum(["local", "regional", "nationwide", "remote", "flexible"]).optional(),
  languages: z.array(text(60)).max(50).optional(),
  experienceYears: z.number().int().min(0).max(80).optional(),
  equipmentNotes: text(1_000).optional(),
  travelCities: z.array(text(80)).max(100).optional(),
  travelRadiusKm: z.number().int().min(0).max(20_000).optional(),
  workingMode: z.enum(["on_site", "remote", "both"]).optional(),
  artistFormat: z.enum(["solo", "duo", "band", "team"]).optional(),
  avatarUrl: text(2_048).optional(),
  avatarAlt: text(200).optional(),
  coverUrl: text(2_048).optional(),
  coverAlt: text(200).optional(),
  published: z.boolean().optional(),
});

const serviceInput = actionObject({
  id: z.union([z.literal(""), objectId]).optional(),
  title: requiredText(120),
  category: requiredText(80),
  description: text(2_000),
  format: z.enum(["on_site", "remote", "both"]),
  pricingMode: z.enum(["fixed_package", "hourly", "starting_at", "quote_required"]),
  duration: requiredText(160),
  inclusions: z.array(text(200)).max(50),
  exclusions: z.array(text(200)).max(50),
  priceInr: z.number().min(0).max(10_000_000).nullable(),
});

const portfolioInput = actionObject({
  type: z.enum(["image", "video", "audio"]),
  title: requiredText(80),
  caption: text(240).optional(),
  mediaUrl: requiredText(2_048),
  publicId: text(256).optional(),
  posterUrl: text(2_048).optional(),
  durationSec: z.number().int().positive().max(180).optional(),
  bytes: z.number().int().positive().max(50 * 1024 * 1024).optional(),
  featured: z.boolean(),
  ownershipConfirmed: z.boolean(),
});

const sendMessageInput = actionObject({
  conversationId: objectId,
  body: text(2_000),
  attachments: z.array(actionObject({ publicId: requiredText(256) })).max(3).default([]),
}).refine(
  (input) => input.body.length > 0 || input.attachments.length > 0,
  "Write a message or attach an image.",
).refine(
  (input) => new Set(input.attachments.map((attachment) => attachment.publicId)).size === input.attachments.length,
  "An image can only be attached once per message.",
);

const gigDraftInput = actionObject({
  title: text(160),
  category: text(80),
  eventType: text(80),
  description: text(4_000),
  eventDate: text(40),
  startTime: text(20),
  endTime: text(20),
  city: text(80),
  venueArea: text(120),
  workingMode: z.enum(["on_site", "remote"]),
  artistsNeeded: z.number().int().min(1).max(100),
  durationSummary: text(160),
  requirements: text(2_000),
  deliverables: text(2_000),
  specialInstructions: text(2_000),
  references: text(2_000),
  equipmentAndSpaceNotes: text(2_000),
  budgetMode: z.enum(["fixed", "range", "open_to_quotes"]),
  budgetMinInr: z.number().min(0).max(10_000_000).nullable(),
  budgetMaxInr: z.number().min(0).max(10_000_000).nullable(),
  travelCovered: z.boolean(),
  applicationDeadline: text(40),
  experiencePreference: text(120),
  locationPreference: text(120),
});

const applicationInput = actionObject({
  gigId: objectId,
  message: text(2_000),
  quotedAmountPaise: z.number().int().min(0).max(1_000_000_000),
  scopeSummary: text(1_000),
  portfolioItemIds: z.array(objectId).max(50),
  availabilityConfirmed: z.boolean(),
  travelCostPaise: z.number().int().min(0).max(1_000_000_000),
  equipmentNotes: text(1_000),
  validUntil: z.string().datetime(),
});

const proposalDraftInput = actionObject({
  amountPaise: z.number().int().min(0).max(1_000_000_000),
  eventDate: text(40),
  duration: text(160),
  deliverables: text(2_000),
  inclusions: z.array(text(200)).max(50),
  exclusions: z.array(text(200)).max(50),
  travelNotes: text(1_000),
  cancellationTerms: text(2_000),
  validUntil: text(40),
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

async function assertOwnsPortfolioItem(itemId: string, user: AuthenticatedUser) {
  const item = await PortfolioItemModel.findById(itemId).lean().exec();
  if (!item) notFound();
  await assertOwnsProfile(String(item.artistId), user);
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

async function assertOwnsNotification(notificationId: string, user: AuthenticatedUser) {
  const notification = await NotificationModel.findById(notificationId).lean().exec();
  if (!notification) notFound();
  assertOwns({ ownerUserId: notification.userId }, user);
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
    roles: [],
    input: emptyInput,
    async handler(context) {
      return deleteAccount(requireUser(context), context.deleteClerkUser);
    },
    write: true,
  }),
  defineAction({
    name: "getPublicArtistProfile",
    roles: ["public"],
    input: actionObject({ profileId: requiredText(40) }),
    async handler(_context, input) {
      const lookup = Types.ObjectId.isValid(input.profileId)
        ? { $or: [{ _id: new Types.ObjectId(input.profileId) }, { slug: input.profileId }] }
        : { slug: input.profileId };
      const profile = await ArtistProfileModel.findOne({ ...lookup, status: "published" }).lean().exec();
      if (!profile) notFound();
      const owner = await UserModel.findOne({ _id: profile.userId, status: "active" }).select("_id").lean().exec();
      if (!owner) notFound();
      const [services, portfolio, blockedDates] = await Promise.all([
        ServiceModel.find({ artistId: profile._id, isActive: true })
          .select("title category description basePricePaise unit minHours durationMinutes inclusions addOns travelFeePaise")
          .sort({ createdAt: 1 }).limit(50).lean().exec(),
        PortfolioItemModel.find({ artistId: profile._id, status: "active" })
          .select("kind url posterUrl durationSec title caption order isCover")
          .sort({ order: 1 }).limit(50).lean().exec(),
        BlockedDateModel.find({
          artistId: profile._id,
          date: { $gte: new Date(new Date().toISOString().slice(0, 10)) },
        }).select("date").sort({ date: 1 }).limit(100).lean().exec(),
      ]);
      const avatar = profile.avatar as { url?: string } | undefined;
      const cover = profile.cover as { url?: string } | undefined;
      return {
        id: String(profile._id),
        slug: profile.slug,
        displayName: profile.displayName,
        tagline: profile.tagline,
        bio: profile.bio,
        primaryCategory: profile.primaryCategory,
        secondaryCategories: profile.secondaryCategories,
        specialties: getPublicSpecialtyChips(profile.quickAnswers, profile.primaryCategory),
        eventSpecialtyChips: getPublicEventSpecialtyChips(profile.quickAnswers),
        city: profile.city,
        state: profile.state,
        serviceCities: profile.serviceCities,
        travel: profile.travel,
        languages: profile.languages,
        experienceYears: profile.experienceYears,
        socials: profile.socials,
        avatarUrl: avatar?.url ?? "",
        coverUrl: cover?.url ?? "",
        status: profile.status,
        publishedAt: profile.publishedAt,
        ratingAvg: profile.ratingAvg,
        ratingCount: profile.ratingCount,
        completedBookings: profile.completedBookings,
        responseStats: profile.responseStats,
        services: services.map((service) => ({
          id: String(service._id),
          title: service.title,
          category: service.category,
          description: service.description,
          basePricePaise: service.basePricePaise,
          unit: service.unit,
          minHours: service.minHours,
          durationMinutes: service.durationMinutes,
          inclusions: service.inclusions,
          addOns: service.addOns,
          travelFeePaise: service.travelFeePaise,
        })),
        portfolio: portfolio.map((item) => ({
          id: String(item._id),
          kind: item.kind,
          url: item.url,
          posterUrl: item.posterUrl,
          durationSec: item.durationSec,
          title: item.title,
          caption: item.caption,
          order: item.order,
          isCover: item.isCover,
        })),
        unavailableDates: blockedDates.map((item) => item.date.toISOString().slice(0, 10)),
      };
    },
  }),
  defineAction({
    name: "listOpenGigs",
    roles: ["public"],
    input: actionObject({
      limit: z.number().int().min(1).max(50).default(50),
      cursor: actionObject({ createdAt: z.string().datetime(), id: objectId }).optional(),
    }),
    async handler(_context, input) {
      const now = new Date();
      const cursorClause = input.cursor
        ? {
          $or: [
            { createdAt: { $lt: new Date(input.cursor.createdAt) } },
            { createdAt: new Date(input.cursor.createdAt), _id: { $lt: new Types.ObjectId(input.cursor.id) } },
          ],
        }
        : {};
      const gigs = await GigModel.find({
        status: "open",
        expiresAt: { $gt: now },
        ...cursorClause,
      }).select("clientId title category secondaryCategories description city venueType eventDate startTime durationHours budgetMinPaise budgetMaxPaise expiresAt createdAt")
        .sort({ createdAt: -1, _id: -1 }).limit(input.limit).lean().exec();
      const activeClients = new Set((await UserModel.find({
        _id: { $in: gigs.map((gig) => gig.clientId) },
        status: "active",
      }).select("_id").lean().exec()).map((user) => String(user._id)));
      return gigs.filter((gig) => activeClients.has(String(gig.clientId))).map((gig) => ({
        id: String(gig._id),
        title: gig.title,
        category: gig.category,
        secondaryCategories: gig.secondaryCategories,
        description: gig.description,
        city: gig.city,
        venueType: gig.venueType,
        eventDate: gig.eventDate,
        startTime: gig.startTime,
        durationHours: gig.durationHours,
        budgetMinPaise: gig.budgetMinPaise,
        budgetMaxPaise: gig.budgetMaxPaise,
        expiresAt: gig.expiresAt,
        createdAt: gig.createdAt,
      }));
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
    name: "getBooking",
    roles: ["artist", "client"],
    input: actionObject({ bookingId: objectId }),
    async handler(context, input) {
      const user = requireUser(context);
      await assertOwnsBooking(input.bookingId, user);
      return BookingModel.findById(input.bookingId)
        .select("artistId clientId gigId applicationId inquiryId serviceId status eventDate eventStartsAt city agreedPaise paymentStatus version createdAt updatedAt")
        .lean().exec();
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
    name: "getConversationMessages",
    roles: ["artist", "client"],
    input: actionObject({ conversationId: objectId }),
    async handler(context, input) {
      const conversation = await assertOwnsConversation(input.conversationId, requireUser(context));
      const messages = await MessageModel.find({ conversationId: conversation._id })
        .select("senderId body flags attachments createdAt")
        .sort({ createdAt: -1 }).limit(200).lean().exec();
      return messages.reverse().map((message) => ({
        id: String(message._id),
        senderId: String(message.senderId),
        body: message.body,
        flags: message.flags,
        attachments: message.attachments,
        createdAt: message.createdAt,
      }));
    },
  }),
  defineAction({
    name: "updateAccount",
    roles: [],
    input: accountPatchInput,
    handler: unavailable,
    write: true,
  }),
  defineAction({
    name: "updateSettings",
    roles: [],
    input: actionObject({
      patch: actionObject({
        notifications: actionObject({
          email: z.boolean().optional(),
          messages: z.boolean().optional(),
          proposals: z.boolean().optional(),
          bookings: z.boolean().optional(),
          marketing: z.boolean().optional(),
        }).optional(),
        profileVisibility: z.enum(["public", "hidden"]).optional(),
        showCityOnProfile: z.boolean().optional(),
        blockedUserIds: z.array(text(80)).max(500).optional(),
      }),
    }),
    handler: unavailable,
    write: true,
  }),
  defineAction({
    name: "requestDeactivation",
    roles: [],
    input: emptyInput,
    handler: unavailable,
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
      return publishProfile(requireUser(context));
    },
    write: true,
  }),
  defineAction({
    name: "saveClientOnboarding",
    roles: ["client"],
    input: actionObject({ input: noExtraRecord, complete: z.boolean() }),
    handler: unavailable,
    write: true,
  }),
  defineAction({
    name: "updateArtistProfile",
    roles: ["artist"],
    input: profilePatchInput,
    async handler(context) {
      await ownedProfile(requireUser(context));
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "upsertServicePackage",
    roles: ["artist"],
    input: serviceInput,
    async handler(context, input) {
      const user = requireUser(context);
      if (input.id) await assertOwnsService(input.id, user);
      else await ownedProfile(user);
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "deleteServicePackage",
    roles: ["artist"],
    input: actionObject({ packageId: objectId }),
    async handler(context, input) {
      await assertOwnsService(input.packageId, requireUser(context));
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "addPortfolioItem",
    roles: ["artist"],
    input: portfolioInput,
    async handler(context, input) {
      const user = requireUser(context);
      const profile = await ownedProfile(user);
      if (!input.ownershipConfirmed) throw new DomainError("invalid_input", "Confirm you own this work or have permission to share it.");

      let publicId = "";
      let deliveryUrl = input.mediaUrl;
      let posterUrl = "";
      let durationSec: number | null = null;
      let bytes = 0;
      if (input.publicId) {
        const purpose = input.type === "image"
          ? "portfolioImage"
          : input.type === "video" ? "portfolioVideo" : "portfolioAudio";
        const asset = await MediaAssetModel.findOne({
          ownerId: new Types.ObjectId(user.id),
          publicId: input.publicId,
          purpose,
          status: "linked",
        }).lean().exec();
        if (!asset || !env.CLOUDINARY_CLOUD_NAME) {
          throw new DomainError("forbidden", "Choose a confirmed upload from your account.");
        }
        publicId = asset.publicId;
        deliveryUrl = mediaUrl(publicId, {
          kind: input.type,
          ...(input.type === "image" ? { w: 1080 } : { format: asset.format }),
        }, env.CLOUDINARY_CLOUD_NAME);
        posterUrl = input.type === "video"
          ? cloudinaryVideoPosterUrl(publicId, env.CLOUDINARY_CLOUD_NAME)
          : "";
        durationSec = asset.durationSec ?? null;
        bytes = asset.bytes;
      } else {
        if (input.type === "image") {
          throw new DomainError("invalid_input", "Portfolio images must be uploaded through the secure media uploader.");
        }
        try {
          if (new URL(input.mediaUrl).protocol !== "https:") throw new Error("not https");
        } catch {
          throw new DomainError("invalid_input", "Use a secure https:// media link.");
        }
      }

      const order = await PortfolioItemModel.countDocuments({ artistId: profile._id, status: "active" }).exec();
      const item = await PortfolioItemModel.create({
        artistId: profile._id,
        kind: input.type,
        publicId,
        url: deliveryUrl,
        posterUrl,
        durationSec,
        bytes,
        title: input.title,
        caption: input.caption ?? "",
        order,
        isCover: input.featured,
        status: "active",
      });
      return {
        id: item._id.toString(),
        type: item.kind,
        title: item.title,
        caption: item.caption,
        mediaUrl: item.url,
        ...(item.publicId ? { publicId: item.publicId } : {}),
        ...(item.posterUrl ? { posterUrl: item.posterUrl } : {}),
        ...(item.durationSec === null ? {} : { durationSec: item.durationSec }),
        bytes: item.bytes,
        featured: item.isCover,
        ownershipConfirmed: true,
      };
    },
    write: true,
  }),
  defineAction({
    name: "updatePortfolioItem",
    roles: ["artist"],
    input: actionObject({ itemId: objectId, patch: portfolioInput.partial() }),
    async handler(context, input) {
      const user = requireUser(context);
      await assertOwnsPortfolioItem(input.itemId, user);
      const item = await PortfolioItemModel.findOne({ _id: input.itemId, status: "active" }).exec();
      if (!item) notFound();
      item.status = "removed";
      await item.save();
      if (item.publicId) {
        const stillReferenced = await PortfolioItemModel.exists({ publicId: item.publicId, status: "active" });
        if (!stillReferenced) {
          await MediaAssetModel.updateOne(
            { ownerId: new Types.ObjectId(user.id), publicId: item.publicId, status: "linked" },
            { $set: { status: "orphan" } },
          ).exec();
        }
      }
      return { removed: true };
    },
    write: true,
  }),
  defineAction({
    name: "removePortfolioItem",
    roles: ["artist"],
    input: actionObject({ itemId: objectId }),
    async handler(context, input) {
      await assertOwnsPortfolioItem(input.itemId, requireUser(context));
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "reorderPortfolio",
    roles: ["artist"],
    input: actionObject({ itemIds: z.array(objectId).max(100) }),
    async handler(context) {
      await ownedProfile(requireUser(context));
      return unavailable();
    },
    write: true,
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
    input: actionObject({ artistProfileId: objectId }),
    handler: unavailable,
    write: true,
  }),
  defineAction({
    name: "saveGig",
    roles: ["client"],
    input: actionObject({
      input: gigDraftInput,
      options: actionObject({ gigId: objectId.optional(), publish: z.boolean() }),
    }),
    async handler(context, input) {
      if (input.options.gigId) await assertOwnsGig(input.options.gigId, requireUser(context));
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "setGigStatus",
    roles: ["client"],
    input: actionObject({ gigId: objectId, status: z.enum(["draft", "open", "paused", "filled", "closed"]) }),
    async handler(context, input) {
      await assertOwnsGig(input.gigId, requireUser(context));
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "applyToGig",
    roles: ["artist"],
    input: applicationInput,
    async handler(context) {
      await ownedProfile(requireUser(context));
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "withdrawApplication",
    roles: ["artist"],
    input: actionObject({ applicationId: objectId }),
    async handler(context, input) {
      const user = requireUser(context);
      const application = await ApplicationModel.findById(input.applicationId).lean().exec();
      if (!application) notFound();
      const profile = await ArtistProfileModel.findById(application.artistId).lean().exec();
      if (!profile) notFound();
      assertOwns({ ownerUserId: profile.userId }, user);
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "setApplicationStatus",
    roles: ["client"],
    input: actionObject({ applicationId: objectId, status: z.enum(["shortlisted", "declined"]) }),
    async handler(context, input) {
      const user = requireUser(context);
      const application = await ApplicationModel.findById(input.applicationId).lean().exec();
      if (!application) notFound();
      const gig = await GigModel.findById(application.gigId).lean().exec();
      if (!gig) notFound();
      assertOwns({ ownerUserId: gig.clientId }, user);
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "openApplicationConversation",
    roles: ["artist", "client"],
    input: actionObject({ applicationId: objectId }),
    async handler(context, input) {
      await assertOwnsApplication(input.applicationId, requireUser(context));
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "startInquiry",
    roles: ["client"],
    input: actionObject({
      artistProfileId: objectId,
      inquiry: noExtraRecord,
      message: requiredText(2_000),
    }),
    handler: unavailable,
    write: true,
  }),
  defineAction({
    name: "sendMessage",
    roles: ["artist", "client"],
    input: sendMessageInput,
    async handler(context, input) {
      const user = requireUser(context);
      const conversation = await assertOwnsConversation(input.conversationId, user);
      const mediaAssets = input.attachments.length
        ? await MediaAssetModel.find({
          ownerId: new Types.ObjectId(user.id),
          purpose: "chatImage",
          contextId: input.conversationId,
          publicId: { $in: input.attachments.map((attachment) => attachment.publicId) },
          status: "linked",
        }).lean().exec()
        : [];
      if (mediaAssets.length !== input.attachments.length || mediaAssets.some((asset) => !asset.url)) {
        throw new DomainError("forbidden", "Choose confirmed chat images from this conversation.");
      }
      const attachments = mediaAssets.map((asset) => ({
        publicId: asset.publicId,
        url: env.CLOUDINARY_CLOUD_NAME
          ? mediaUrl(asset.publicId, { kind: "image", w: 640 }, env.CLOUDINARY_CLOUD_NAME)
          : asset.url!,
        kind: "image" as const,
      }));
      const textBody = input.body.trim();
      const message = await MessageModel.create({
        conversationId: conversation._id,
        senderId: new Types.ObjectId(user.id),
        body: textBody,
        attachments,
      });
      const recipientId = conversation.participants.find((participant: Types.ObjectId) => String(participant) !== user.id);
      const preview = textBody || "[Image]";
      if (recipientId) {
        await ConversationModel.updateOne(
          { _id: conversation._id },
          {
            $set: { lastMessageAt: message.createdAt, lastMessagePreview: preview.slice(0, 240) },
            $inc: { [`unread.${String(recipientId)}`]: 1 },
          },
        ).exec();
      }
      return { messageId: message._id.toString() };
    },
    write: true,
  }),
  defineAction({
    name: "markConversationRead",
    roles: ["artist", "client"],
    input: actionObject({ conversationId: objectId }),
    async handler(context, input) {
      await assertOwnsConversation(input.conversationId, requireUser(context));
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "sendProposal",
    roles: ["artist", "client"],
    input: actionObject({ conversationId: objectId, draft: proposalDraftInput }),
    async handler(context, input) {
      await assertOwnsConversation(input.conversationId, requireUser(context));
      return unavailable();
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
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "withdrawProposal",
    roles: ["artist", "client"],
    input: actionObject({ conversationId: objectId, proposalId: objectId }),
    async handler(context, input) {
      await assertOwnsConversation(input.conversationId, requireUser(context));
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "transitionBooking",
    roles: ["artist", "client"],
    input: actionObject({
      bookingId: objectId,
      to: z.enum(["inquiry", "proposal_received", "negotiating", "offer_accepted", "awaiting_payment", "confirmed", "in_progress", "completion_pending", "completed", "cancelled", "disputed"]),
      reason: text(500).optional(),
    }),
    async handler(context, input) {
      await assertOwnsBooking(input.bookingId, requireUser(context));
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "createPaymentOrder",
    roles: ["client"],
    input: actionObject({ bookingId: objectId }),
    async handler(context, input) {
      await assertOwnsBooking(input.bookingId, requireUser(context), true);
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "markNotificationRead",
    roles: [],
    input: actionObject({ notificationId: objectId }),
    async handler(context, input) {
      await assertOwnsNotification(input.notificationId, requireUser(context));
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "markAllNotificationsRead",
    roles: [],
    input: emptyInput,
    handler: unavailable,
    write: true,
  }),
  defineAction({
    name: "submitReview",
    roles: ["client"],
    input: actionObject({
      bookingId: objectId,
      ratings: actionObject({
        overall: z.number().int().min(1).max(5),
        professionalism: z.number().int().min(1).max(5),
        communication: z.number().int().min(1).max(5),
        quality: z.number().int().min(1).max(5),
        punctuality: z.number().int().min(1).max(5),
      }),
      text: text(1_000),
    }),
    async handler(context, input) {
      await assertOwnsBooking(input.bookingId, requireUser(context), true);
      return unavailable();
    },
    write: true,
  }),
  defineAction({
    name: "report",
    roles: [],
    input: actionObject({
      targetType: z.enum(["user", "artist_profile", "gig", "review", "booking"]),
      targetId: requiredText(80),
      reason: requiredText(120),
      details: text(2_000),
    }),
    handler: unavailable,
    write: true,
  }),
  defineAction({
    name: "blockUser",
    roles: [],
    input: actionObject({ userId: requiredText(80) }),
    handler: unavailable,
    write: true,
  }),
  defineAction({
    name: "createSupportTicket",
    roles: [],
    input: actionObject({
      issueType: z.enum(["booking_issue", "cancellation_refund", "artist_safety", "account_help", "partnership", "dispute"]),
      bookingReference: text(80),
      name: requiredText(120),
      email: z.string().trim().email().max(320),
      message: requiredText(4_000),
    }),
    handler: unavailable,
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
  "resetDemoData",
  "subscribe",
] as const;

export function isActionAllowed(action: RpcAction, user: AuthenticatedUser | null): boolean {
  if (action.roles.includes("public")) return true;
  if (!user) return false;
  if (user.isAdmin) return true;
  if (action.roles.length === 0) return true;
  return action.roles.some((role) => role !== "public" && role !== "admin" && user.roles.includes(role));
}

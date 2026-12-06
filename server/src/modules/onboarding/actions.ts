import { Types } from "mongoose";
import { recomputeArtistPricing } from "../search/pricing";
import { assertNotOnHold } from "../artistProfile/actions";
import { z } from "zod";
import { canPublish, type PublishProfile, type PublishService } from "../../../../src/domain/canPublish";
import { currentLegalConsent, LEGAL_VERSIONS } from "../../../../src/domain/legalVersions.js";
import {
  ONBOARDING_CATEGORY_FOLLOW_UPS,
  ONBOARDING_CATEGORIES,
  ONBOARDING_CORE_QUESTIONS,
  ONBOARDING_TATTOO_HYGIENE,
  ONBOARDING_COMMON_QUESTION_KEYS,
  type OnboardingCategory,
} from "../../../../src/domain/onboardingQuestions";
import { DomainError } from "../../lib/errors";
import {
  AvailabilityRuleModel,
  ArtistProfileModel,
  MediaAssetModel,
  PortfolioItemModel,
  ReportModel,
  ServiceModel,
} from "../../models/Marketplace";
import { allowedSocialUrl, safeWebsiteUrl } from "../../models/fields";
import { UserModel } from "../../models/User";
import type { AuthenticatedUser } from "../../middleware/auth";
import { acceptTerms } from "../auth/actions";

const text = (maximum: number) => z.string().trim().max(maximum);
const requiredText = (maximum: number, minimum = 1) => z.string().trim().min(minimum).max(maximum);
const categories = z.enum(ONBOARDING_CATEGORIES);

const basicsSchema = z.object({
  displayName: requiredText(120),
  primaryCategory: categories,
  city: requiredText(80),
  state: requiredText(80),
}).strict();

function questionSchema(question: (typeof ONBOARDING_CORE_QUESTIONS)[number], partial: boolean): z.ZodType {
  let schema: z.ZodType;
  if (question.kind === "single") {
    schema = z.enum(question.options as [string, ...string[]]);
  } else if (question.kind === "multi") {
    schema = z.array(z.enum(question.options as [string, ...string[]]))
      .min(partial ? 0 : 1)
      .max(question.maxSelections ?? question.options.length)
      .refine((items) => new Set(items).size === items.length);
  } else {
    schema = (partial
      ? z.string().trim().max(question.maxLength)
      : requiredText(question.maxLength, question.minLength))
      .refine((value) => !question.plainText || !/[<>]/.test(value), "Use plain text only.");
  }
  return partial ? schema.optional() : schema;
}

function quickAnswersSchema(category: OnboardingCategory, partial = false) {
  const shape: Record<string, z.ZodType> = {};
  const questions = [
    ...ONBOARDING_CORE_QUESTIONS,
    ...ONBOARDING_CATEGORY_FOLLOW_UPS[category],
  ];
  for (const question of questions) {
    shape[question.key] = questionSchema(question, partial);
  }
  if (category === "tattoo-artists") {
    for (const confirmation of ONBOARDING_TATTOO_HYGIENE) {
      shape[confirmation.key] = partial ? z.boolean().optional() : z.literal(true);
    }
  }
  const schema = z.object(shape).strict();
  return partial
    ? schema.refine((answers) => Object.keys(answers).length > 0, "Provide answers to save this question page.")
    : schema;
}

const imageSchema = z.object({
  publicId: requiredText(256),
  url: z.string().trim().url().max(2_048).refine((value) => {
    try {
      return new URL(value).hostname === "res.cloudinary.com";
    } catch {
      return false;
    }
  }, "Choose a Cloudinary image."),
  bytes: z.number().int().positive().max(10 * 1024 * 1024),
}).strict();

const imagesSchema = z.object({
  avatar: imageSchema.extend({ bytes: z.number().int().positive().max(5 * 1024 * 1024) }),
  cover: imageSchema.extend({ bytes: z.number().int().positive().max(8 * 1024 * 1024) }).optional(),
}).strict();

const socialsSchema = z.object({
  instagram: text(200).optional(),
  youtube: text(200).optional(),
  website: text(200).optional(),
}).strict().refine((socials) => (
  (socials.instagram === undefined || allowedSocialUrl(socials.instagram, ["instagram.com", "www.instagram.com"]))
  && (socials.youtube === undefined || allowedSocialUrl(socials.youtube, ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"]))
  && (socials.website === undefined || safeWebsiteUrl(socials.website))
), "Use secure links from the supported social and website hosts.");

const profileSchema = z.object({
  tagline: requiredText(90).optional(),
  bio: requiredText(1_500).optional(),
  languages: z.array(requiredText(60)).min(1).max(20).optional(),
  experienceYears: z.number().int().min(0).max(80).optional(),
  socials: socialsSchema.optional(),
}).strict();

const addOnSchema = z.object({
  title: requiredText(100),
  pricePaise: z.number().int().min(0).max(1_000_000_000),
}).strict();

const serviceSchema = z.object({
  id: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  title: requiredText(120),
  category: requiredText(80),
  description: text(2_000),
  basePricePaise: z.number().int().min(0).max(1_000_000_000),
  unit: z.enum(["per_event", "per_hour", "per_day", "per_piece"]),
  minHours: z.number().min(0).optional(),
  durationMinutes: z.number().int().min(0).optional(),
  inclusions: z.array(text(200)).max(50),
  addOns: z.array(addOnSchema).max(20),
  travelFeePaise: z.number().int().min(0).max(1_000_000_000),
}).strict();

const servicesSchema = z.object({
  services: z.array(serviceSchema).min(1).max(30),
}).strict();

const availabilitySchema = z.object({
  weekly: z.array(z.object({
    day: z.number().int().min(0).max(6),
    available: z.boolean(),
  }).strict()).length(7).refine((days) => new Set(days.map((day) => day.day)).size === 7),
  leadTimeDays: z.number().int().min(0).max(365),
  maxBookingsPerDay: z.number().int().min(1).max(100),
}).strict();

const termsSchema = z.object({
  termsAccepted: z.literal(true),
  privacyAccepted: z.literal(true),
  artistAgreementAccepted: z.literal(true),
  adultConfirmed: z.literal(true),
}).strict();

interface OnboardingImageRecord {
  publicId?: string;
  url?: string;
}

interface OnboardingProfileRecord {
  _id: Types.ObjectId;
  displayName: string;
  primaryCategory: string;
  city: string;
  state: string;
  quickAnswers?: unknown;
  avatar?: OnboardingImageRecord;
  cover?: OnboardingImageRecord;
  tagline: string;
  bio: string;
  languages: string[];
  experienceYears: number;
  socials?: { instagram?: string; youtube?: string; website?: string };
  tattooHygieneConfirmedAt: Date | null;
}

interface OnboardingUserRecord {
  _id: Types.ObjectId;
  status: string;
  roles: string[];
  onboarding: { artist: { step: number; completedAt: Date | null } };
  consents: {
    termsAt: Date | null;
    privacyAt: Date | null;
    artistAgreementAt: Date | null;
    adultConfirmedAt: Date | null;
    termsVersion: string;
    privacyVersion: string;
    artistAgreementVersion: string;
  };
}

interface AvailabilityRecord {
  weekly: { day: number; available: boolean }[];
  leadTimeDays: number;
  maxBookingsPerDay: number;
}

interface OnboardingServiceRecord extends PublishService {
  _id: Types.ObjectId;
  title: string;
  category: string;
  description: string;
  unit: string;
  minHours?: number | null;
  durationMinutes?: number | null;
  inclusions: string[];
  addOns: { title: string; pricePaise: number }[];
  travelFeePaise: number;
}

function invalidInput(message: string): never {
  throw new DomainError("invalid_input", message);
}

function parseStepData<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    invalidInput(parsed.error.issues[0]?.message ?? "Complete this onboarding step with valid details.");
  }
  return parsed.data;
}

function slugFor(displayName: string, userId: string): string {
  const base = displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "artist";
  return `${base}-${userId.replace(/[^a-f\d]/gi, "").slice(-6)}`.slice(0, 40);
}

function idFor(user: AuthenticatedUser): Types.ObjectId {
  return new Types.ObjectId(user.id);
}

async function loadUser(user: AuthenticatedUser) {
  const record = await UserModel.findById(idFor(user)).exec();
  if (!record || record.status !== "active") throw new DomainError("not_found", "Your account could not be found.");
  if (!record.roles.includes("artist")) throw new DomainError("forbidden", "Choose the artist role before continuing.");
  return record;
}

async function loadProfile(user: AuthenticatedUser) {
  const profile = await ArtistProfileModel.findOne({ userId: idFor(user) }).exec();
  if (!profile) invalidInput("Complete the basics step before continuing.");
  return profile;
}

function isValidQuickAnswers(profile: { primaryCategory?: string; quickAnswers?: unknown }): boolean {
  if (!profile.primaryCategory || !ONBOARDING_CATEGORIES.includes(profile.primaryCategory as OnboardingCategory)) return false;
  return quickAnswersSchema(profile.primaryCategory as OnboardingCategory).safeParse(profile.quickAnswers).success;
}

function consentIsValid(user: {
  consents: {
    termsAt?: Date | null;
    privacyAt?: Date | null;
    artistAgreementAt?: Date | null;
    adultConfirmedAt?: Date | null;
    termsVersion?: string;
    privacyVersion?: string;
    artistAgreementVersion?: string;
  };
}): boolean {
  return Boolean(
    user.consents.termsAt
    && user.consents.privacyAt
    && user.consents.artistAgreementAt
    && user.consents.adultConfirmedAt
    && user.consents.termsVersion === LEGAL_VERSIONS.terms
    && user.consents.privacyVersion === LEGAL_VERSIONS.privacy
    && user.consents.artistAgreementVersion === LEGAL_VERSIONS.artistAgreement,
  );
}

async function stepIsValid(
  step: number,
  profile: OnboardingProfileRecord | null,
  user: OnboardingUserRecord | null,
) {
  if (step === 1) return Boolean(user?.roles.includes("artist"));
  if (!profile || !user) return false;
  if (step === 2) {
    return Boolean(profile.displayName.trim() && profile.primaryCategory && profile.city.trim() && profile.state.trim());
  }
  if (step === 3) return isValidQuickAnswers(profile);
  if (step === 4) return Boolean(profile.avatar?.url);
  if (step === 5) {
    return Boolean(
      profile.tagline.trim()
      && profile.bio.trim()
      && profile.languages.length > 0
      && Number.isInteger(profile.experienceYears),
    );
  }
  if (step === 6) {
    return (await ServiceModel.exists({ artistId: profile._id, isActive: true })) !== null;
  }
  if (step === 7) {
    const availability = await AvailabilityRuleModel.findOne({ artistId: profile._id }).lean().exec() as AvailabilityRecord | null;
    return Boolean(
      availability
      && availability.weekly.length === 7
      && new Set(availability.weekly.map((day) => day.day)).size === 7
      && Number.isInteger(availability.leadTimeDays)
      && Number.isInteger(availability.maxBookingsPerDay),
    );
  }
  if (step === 8) return consentIsValid(user);
  return false;
}

function onboardingImage(profile: { publicId?: string; url?: string } | null | undefined) {
  return {
    publicId: profile?.publicId ?? "",
    url: profile?.url ?? "",
  };
}

async function progressFor(user: AuthenticatedUser) {
  const [recordResult, profileResult] = await Promise.all([
    UserModel.findById(idFor(user)).lean().exec(),
    ArtistProfileModel.findOne({ userId: idFor(user) }).lean().exec(),
  ]);
  const record = recordResult as OnboardingUserRecord | null;
  const profile = profileResult as OnboardingProfileRecord | null;
  if (!record || record.status !== "active") throw new DomainError("not_found", "Your account could not be found.");
  if (!record.roles.includes("artist")) throw new DomainError("forbidden", "Choose the artist role before continuing.");

  const [profileResultForValidation, userResultForValidation] = await Promise.all([
    profile ? ArtistProfileModel.findById(profile._id).exec() : Promise.resolve(null),
    UserModel.findById(record._id).exec(),
  ]);
  const profileDoc = profileResultForValidation as OnboardingProfileRecord | null;
  const userDoc = userResultForValidation as OnboardingUserRecord | null;
  const completedSteps: number[] = [];
  for (let step = 1; step <= 8; step += 1) {
    if (!await stepIsValid(step, profileDoc, userDoc)) break;
    completedSteps.push(step);
  }
  const step = completedSteps.length === 8 ? 8 : completedSteps.length + 1;

  let services: OnboardingServiceRecord[] = [];
  let availability: AvailabilityRecord | null = null;
  let portfolioCount = 0;
  if (profile) {
    const [serviceResults, availabilityResult, count] = await Promise.all([
      ServiceModel.find({ artistId: profile._id, isActive: true }).sort({ createdAt: 1 }).lean().exec(),
      AvailabilityRuleModel.findOne({ artistId: profile._id }).lean().exec(),
      PortfolioItemModel.countDocuments({ artistId: profile._id, status: "active" }),
    ]);
    services = serviceResults as OnboardingServiceRecord[];
    availability = availabilityResult as AvailabilityRecord | null;
    portfolioCount = count;
  }

  const publicProfile: PublishProfile = {
    displayName: profile?.displayName ?? "",
    primaryCategory: profile?.primaryCategory ?? "",
    city: profile?.city ?? "",
    avatar: profile?.avatar?.url ? { url: profile.avatar.url } : null,
    tagline: profile?.tagline ?? "",
    bio: profile?.bio ?? "",
    activePortfolioItems: portfolioCount,
    services: services.map((service) => ({ isActive: service.isActive, basePricePaise: service.basePricePaise })),
    consents: {
      termsAt: record.consents.termsAt,
      privacyAt: record.consents.privacyAt,
      artistAgreementAt: record.consents.artistAgreementAt,
      adultConfirmedAt: record.consents.adultConfirmedAt,
      termsVersion: record.consents.termsVersion,
      privacyVersion: record.consents.privacyVersion,
      artistAgreementVersion: record.consents.artistAgreementVersion,
    },
    tattooHygieneConfirmedAt: profile?.tattooHygieneConfirmedAt ?? null,
  };

  return {
    step,
    completedSteps,
    profile: {
      displayName: profile?.displayName ?? "",
      primaryCategory: profile?.primaryCategory ?? "",
      city: profile?.city ?? "",
      state: profile?.state ?? "",
      quickAnswers: (profile?.quickAnswers ?? {}) as Record<string, unknown>,
      avatar: onboardingImage(profile?.avatar),
      cover: onboardingImage(profile?.cover),
      tagline: profile?.tagline ?? "",
      bio: profile?.bio ?? "",
      languages: profile?.languages ?? [],
      experienceYears: profile?.experienceYears ?? 0,
      socials: {
        instagram: profile?.socials?.instagram ?? "",
        youtube: profile?.socials?.youtube ?? "",
        website: profile?.socials?.website ?? "",
      },
    },
    services: services.map((service) => ({
      id: String(service._id),
      title: service.title,
      category: service.category,
      description: service.description,
      basePricePaise: service.basePricePaise,
      unit: service.unit,
      ...(typeof service.minHours === "number" ? { minHours: service.minHours } : {}),
      ...(typeof service.durationMinutes === "number" ? { durationMinutes: service.durationMinutes } : {}),
      inclusions: service.inclusions,
      addOns: service.addOns.map((addOn) => ({ title: addOn.title, pricePaise: addOn.pricePaise })),
      travelFeePaise: service.travelFeePaise,
      isActive: service.isActive,
    })),
    availability: {
      weekly: availability?.weekly ?? Array.from({ length: 7 }, (_, day) => ({ day, available: day < 5 })),
      leadTimeDays: availability?.leadTimeDays ?? 0,
      maxBookingsPerDay: availability?.maxBookingsPerDay ?? 1,
    },
    consents: {
      termsAccepted: Boolean(record.consents.termsAt && record.consents.termsVersion === LEGAL_VERSIONS.terms),
      privacyAccepted: Boolean(record.consents.privacyAt && record.consents.privacyVersion === LEGAL_VERSIONS.privacy),
      artistAgreementAccepted: Boolean(record.consents.artistAgreementAt && record.consents.artistAgreementVersion === LEGAL_VERSIONS.artistAgreement),
      adultConfirmed: Boolean(record.consents.adultConfirmedAt),
    },
    completedAt: record.onboarding.artist.completedAt?.toISOString() ?? null,
    missing: canPublish(publicProfile).missing,
  };
}

async function refreshStoredStep(user: AuthenticatedUser): Promise<void> {
  const progress = await progressFor(user);
  await UserModel.updateOne(
    { _id: idFor(user), status: "active" },
    { $set: { "onboarding.artist.step": progress.step } },
  ).exec();
}

async function saveImages(
  user: AuthenticatedUser,
  profileId: Types.ObjectId,
  parsed: z.output<typeof imagesSchema>,
): Promise<void> {
  const requestedAssets = [
    { requested: parsed.avatar, purpose: "avatar" as const },
    ...(parsed.cover ? [{ requested: parsed.cover, purpose: "cover" as const }] : []),
  ];
  const confirmedAssets = await Promise.all(requestedAssets.map(async ({ requested, purpose }) => {
    const asset = await MediaAssetModel.findOne({
      ownerId: idFor(user),
      publicId: requested.publicId,
      purpose,
      resourceType: "image",
      status: "linked",
    }).lean().exec();
    if (!asset || !asset.url || asset.bytes !== requested.bytes) {
      throw new DomainError("forbidden", "Choose a confirmed upload from your account.");
    }
    return { purpose, publicId: asset.publicId, url: asset.url };
  }));
  const existingProfile = await ArtistProfileModel.findOne({ _id: profileId, userId: idFor(user) })
    .select("avatar cover")
    .lean()
    .exec();
  if (!existingProfile) throw new DomainError("not_found", "Create your artist profile first.");

  await ArtistProfileModel.updateOne(
    { _id: profileId, userId: idFor(user) },
    {
      $set: {
        avatar: confirmedAssets.find((asset) => asset.purpose === "avatar"),
        ...(confirmedAssets.some((asset) => asset.purpose === "cover")
          ? { cover: confirmedAssets.find((asset) => asset.purpose === "cover") }
          : {}),
      },
    },
  ).exec();

  const oldAssets = [
    ...(existingProfile.avatar?.publicId && existingProfile.avatar.publicId !== parsed.avatar.publicId
      ? [{ publicId: existingProfile.avatar.publicId, purpose: "avatar" }]
      : []),
    ...(parsed.cover && existingProfile.cover?.publicId && existingProfile.cover.publicId !== parsed.cover.publicId
      ? [{ publicId: existingProfile.cover.publicId, purpose: "cover" }]
      : []),
  ];
  if (oldAssets.length) {
    await MediaAssetModel.updateMany(
      { ownerId: idFor(user), status: "linked", $or: oldAssets },
      { $set: { status: "orphan" } },
    ).exec();
  }
}

async function saveServices(profileId: Types.ObjectId, user: AuthenticatedUser, values: z.output<typeof servicesSchema>["services"]) {
  const retained = new Set(values.flatMap((service) => service.id ? [service.id] : []));
  const existing = await ServiceModel.find({ artistId: profileId, isActive: true }).exec();
  for (const service of existing) {
    if (!retained.has(service._id.toString())) service.isActive = false;
    await service.save();
  }
  for (const service of values) {
    const { id, ...fields } = service;
    if (!id) {
      await ServiceModel.create({ artistId: profileId, ...fields, isActive: true });
      continue;
    }
    const current = await ServiceModel.findById(id).exec();
    if (!current || String(current.artistId) !== profileId.toString()) {
      throw new DomainError("forbidden", "That service does not belong to your artist profile.");
    }
    current.set({ ...fields, isActive: true });
    await current.save();
  }
  await recomputeArtistPricing(profileId);
}

async function createTattooReviewFlag(user: AuthenticatedUser, profileId: Types.ObjectId): Promise<void> {
  const flag = {
    reporterId: idFor(user),
    targetType: "artist_profile",
    targetId: profileId,
    reason: "tattoo_hygiene_review",
    status: "open",
  };
  await ReportModel.updateOne(flag, {
    $setOnInsert: { ...flag, details: "Tattoo artist profile requires an admin hygiene review." },
  }, { upsert: true, runValidators: true }).exec();
}

async function applyStep(user: AuthenticatedUser, step: number, data: unknown): Promise<void> {
  if (step === 2) {
    const values = parseStepData(basicsSchema, data);
    const existing = await ArtistProfileModel.findOne({ userId: idFor(user) }).exec();
    if (!existing) {
      await ArtistProfileModel.create({
        userId: idFor(user),
        slug: slugFor(values.displayName, user.id),
        ...values,
        status: "draft",
      });
    } else {
      const categoryChanged = existing.primaryCategory !== values.primaryCategory;
      const commonAnswers = categoryChanged
        ? Object.fromEntries(ONBOARDING_COMMON_QUESTION_KEYS.flatMap((key) => (
          existing.quickAnswers && key in existing.quickAnswers
            ? [[key, existing.quickAnswers[key]]]
            : []
        )))
        : undefined;
      existing.set({
        ...values,
        ...(categoryChanged ? { quickAnswers: commonAnswers, tattooHygieneConfirmedAt: null } : {}),
        status: "draft",
      });
      await existing.save();
    }
    return;
  }

  const profile = await loadProfile(user);
  if (step === 3) {
    const category = profile.primaryCategory as OnboardingCategory;
    const answers = parseStepData(quickAnswersSchema(category, true), data);
    const existingAnswers = profile.quickAnswers
      && typeof profile.quickAnswers === "object"
      && !Array.isArray(profile.quickAnswers)
      ? profile.quickAnswers as Record<string, unknown>
      : {};
    const mergedAnswers = { ...existingAnswers, ...answers };
    profile.quickAnswers = mergedAnswers;
    const tattooConfirmed = category === "tattoo-artists"
      && ONBOARDING_TATTOO_HYGIENE.every(({ key }) => mergedAnswers[key] === true);
    if (tattooConfirmed) {
      profile.tattooHygieneConfirmedAt = profile.tattooHygieneConfirmedAt ?? new Date();
    } else {
      profile.tattooHygieneConfirmedAt = null;
    }
    profile.status = "draft";
    await profile.save();
    if (tattooConfirmed) await createTattooReviewFlag(user, profile._id);
    return;
  }
  if (step === 4) {
    const images = parseStepData(imagesSchema, data);
    await saveImages(user, profile._id, images);
    return;
  }
  if (step === 5) {
    const values = parseStepData(profileSchema, data);
    profile.set({ ...values, status: "draft" });
    await profile.save();
    return;
  }
  if (step === 6) {
    const values = parseStepData(servicesSchema, data);
    await saveServices(profile._id, user, values.services);
    return;
  }
  if (step === 7) {
    const values = parseStepData(availabilitySchema, data);
    await AvailabilityRuleModel.findOneAndUpdate(
      { artistId: profile._id },
      { $set: values, $setOnInsert: { artistId: profile._id } },
      { upsert: true, returnDocument: "after", runValidators: true },
    ).exec();
    return;
  }
  if (step === 8) {
    const values = parseStepData(termsSchema, data);
    await acceptTerms(user, currentLegalConsent(values.adultConfirmed));
    return;
  }
  invalidInput("Unknown onboarding step.");
}

export async function getOnboarding(user: AuthenticatedUser) {
  await loadUser(user);
  return progressFor(user);
}

export async function saveOnboardingStep(
  user: AuthenticatedUser,
  step: number,
  data: unknown,
) {
  const record = await loadUser(user);
  if (!Number.isInteger(step) || step < 2 || step > 8) invalidInput("Choose an onboarding step from 2 to 8.");
  const profile = await ArtistProfileModel.findOne({ userId: idFor(user) }).exec();
  for (let previous = 1; previous < step; previous += 1) {
    if (!await stepIsValid(previous, profile, record)) {
      invalidInput(`Complete step ${previous} before saving step ${step}.`);
    }
  }
  await applyStep(user, step, data);
  await refreshStoredStep(user);
  return progressFor(user);
}

function publishProfileInput(
  user: OnboardingUserRecord | null,
  profile: OnboardingProfileRecord | null,
  portfolioCount: number,
  services: PublishService[],
): PublishProfile {
  if (!user || !profile) throw new DomainError("not_found", "Your artist profile could not be found.");
  return {
    displayName: profile.displayName,
    primaryCategory: profile.primaryCategory,
    city: profile.city,
    avatar: profile.avatar?.url ? { url: profile.avatar.url } : null,
    tagline: profile.tagline,
    bio: profile.bio,
    activePortfolioItems: portfolioCount,
    services,
    consents: user.consents,
    tattooHygieneConfirmedAt: profile.tattooHygieneConfirmedAt,
  };
}

async function gateFor(user: AuthenticatedUser, requireCompleted: boolean) {
  const [recordResult, profile] = await Promise.all([
    UserModel.findById(idFor(user)).exec(),
    ArtistProfileModel.findOne({ userId: idFor(user) }).exec(),
  ]);
  const record = recordResult as OnboardingUserRecord | null;
  if (!record || !profile) throw new DomainError("not_found", "Your artist profile could not be found.");
  if (requireCompleted && !record.onboarding.artist.completedAt) {
    invalidInput("Complete all eight onboarding steps before publishing.");
  }
  const [portfolioCount, services] = await Promise.all([
    PortfolioItemModel.countDocuments({ artistId: profile._id, status: "active" }),
    ServiceModel.find({ artistId: profile._id, isActive: true }).select("isActive basePricePaise").lean().exec() as Promise<PublishService[]>,
  ]);
  return {
    profile,
    result: canPublish(publishProfileInput(record, profile as OnboardingProfileRecord, portfolioCount, services)),
  };
}

export async function completeOnboarding(user: AuthenticatedUser) {
  const progress = await progressFor(user);
  if (progress.completedSteps.length !== 8) {
    const nextStep = progress.step;
    invalidInput(`Complete step ${nextStep} before finishing onboarding.`);
  }
  await UserModel.updateOne(
    { _id: idFor(user), status: "active", "onboarding.artist.completedAt": null },
    { $set: { "onboarding.artist.completedAt": new Date(), "onboarding.artist.step": 8 } },
  ).exec();

  const { profile, result } = await gateFor(user, true);
  if (profile.staffHold) {
    profile.status = "paused";
    profile.publishedAt = null;
  } else if (result.canPublish) {
    profile.status = "published";
    profile.publishedAt = new Date();
  } else {
    profile.status = "draft";
    profile.publishedAt = null;
  }
  await profile.save();
  return { completed: true, published: result.canPublish && !profile.staffHold, missing: result.missing };
}

export async function publishProfile(user: AuthenticatedUser) {
  const { profile, result } = await gateFor(user, true);
  assertNotOnHold(profile);
  if (!result.canPublish) {
    throw new DomainError("invalid_input", `Your profile is missing: ${result.missing.map((item) => item.item).join(", ")}.`);
  }
  profile.status = "published";
  profile.publishedAt = new Date();
  await profile.save();
  return { published: true, missing: [] };
}

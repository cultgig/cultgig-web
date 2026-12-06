import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import { z } from "zod";
import {
  ARTIST_SLUG_PATTERN,
  RESERVED_ARTIST_SLUGS,
  isValidArtistSlug,
} from "../../../../src/domain/artistSlug";
import { SHOWN_REVIEW_STATUSES } from "../../../../src/domain/reviews";
import { reviewsAfter } from "../reviews/actions";
import { canPublish, type PublishProfile, type PublishService } from "../../../../src/domain/canPublish";
import { addCalendarDays, isDateBookable, istDateOnly } from "../../../../src/domain/availability";
import {
  getPublicEventSpecialtyChips,
  getPublicSpecialtyChips,
  ONBOARDING_CATEGORIES,
} from "../../../../src/domain/onboardingQuestions";
import { DomainError } from "../../lib/errors";
import {
  ArtistProfileModel,
  AvailabilityRuleModel,
  BlockedDateModel,
  BookingModel,
  MediaAssetModel,
  PortfolioItemModel,
  ReviewModel,
  ServiceModel,
  SlugReservationModel,
} from "../../models/Marketplace";
import { allowedSocialUrl, safeWebsiteUrl } from "../../models/fields";
import { UserModel } from "../../models/User";
import type { AuthenticatedUser } from "../../middleware/auth";

const text = (maximum: number) => z.string().trim().max(maximum);
const requiredText = (maximum: number) => z.string().trim().min(1).max(maximum);

export const artistSlugSchema = z.string().trim().toLowerCase().regex(ARTIST_SLUG_PATTERN).refine(
  (slug) => !RESERVED_ARTIST_SLUGS.has(slug),
  "That profile address is reserved.",
);

function isInstagramValue(value: string): boolean {
  return /^@?[a-zA-Z0-9._]{1,30}$/.test(value)
    || allowedSocialUrl(value, ["instagram.com", "www.instagram.com"]);
}

function isYoutubeValue(value: string): boolean {
  return /^@[a-zA-Z0-9._-]{1,60}$/.test(value)
    || allowedSocialUrl(value, ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"]);
}

const socialsSchema = z.object({
  instagram: text(200).optional(),
  youtube: text(200).optional(),
  website: text(200).optional(),
}).strict().refine((value) => (
  (value.instagram === undefined || !value.instagram || isInstagramValue(value.instagram))
  && (value.youtube === undefined || !value.youtube || isYoutubeValue(value.youtube))
  && (value.website === undefined || !value.website || safeWebsiteUrl(value.website))
), "Use an Instagram handle or link, a YouTube handle or link, and a secure website URL.");

const profilePatchFields = {
  slug: artistSlugSchema.optional(),
  displayName: text(120).optional(),
  tagline: text(90).optional(),
  bio: text(1_500).optional(),
  primaryCategory: z.enum(ONBOARDING_CATEGORIES).optional(),
  secondaryCategories: z.array(z.enum(ONBOARDING_CATEGORIES)).max(3).optional(),
  city: text(80).optional(),
  state: text(80).optional(),
  serviceCities: z.array(text(80)).max(100).optional(),
  travel: z.enum(["local", "regional", "nationwide", "remote", "flexible"]).optional(),
  travelRadiusKm: z.number().int().min(0).max(20_000).optional(),
  workingMode: z.enum(["on_site", "remote", "both"]).optional(),
  artistFormat: z.enum(["solo", "group"]).optional(),
  languages: z.array(requiredText(60)).max(20).optional(),
  experienceYears: z.number().int().min(0).max(80).optional(),
  equipmentNotes: text(1_000).optional(),
  avatarUrl: text(2_048).optional(),
  coverUrl: text(2_048).optional(),
  socials: socialsSchema.optional(),
  tattooHygieneConfirmed: z.literal(true).optional(),
};

const nonSlugProfilePatchFields = (({ slug: _slug, tattooHygieneConfirmed: _tattooHygieneConfirmed, ...fields }) => fields)(profilePatchFields);

export const profilePatchSchema = z.object(profilePatchFields)
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one profile field.");

export const legacyProfilePatchSchema = z.object(nonSlugProfilePatchFields)
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one profile field.");

export const slugCheckInputSchema = z.object({
  slug: z.string().trim().toLowerCase().regex(ARTIST_SLUG_PATTERN),
}).strict();

export const publicArtistInputSchema = z.object({
  slug: z.string().trim().min(1).max(40),
  cursor: z.object({ createdAt: z.string().datetime(), id: z.string().regex(/^[a-f\d]{24}$/i) }).strict().optional(),
  limit: z.number().int().min(1).max(20).optional(),
}).strict();

function plainText(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeSocials(socials: z.output<typeof socialsSchema>) {
  const normalizeHandle = (value: string | undefined) => {
    if (!value) return "";
    if (/^https:\/\//i.test(value)) return value.trim();
    return value.trim().replace(/^@/, "");
  };
  return {
    instagram: normalizeHandle(socials.instagram),
    youtube: socials.youtube && !/^https:\/\//i.test(socials.youtube)
      ? `@${socials.youtube.trim().replace(/^@/, "")}`
      : socials.youtube?.trim() ?? "",
    website: socials.website?.trim() ?? "",
  };
}

function asId(value: unknown): string {
  return value == null ? "" : String(value);
}

function toPublishInput(
  profile: Record<string, any>,
  consents: Record<string, any>,
  portfolioCount: number,
  services: readonly PublishService[],
): PublishProfile {
  return {
    displayName: profile.displayName ?? "",
    primaryCategory: profile.primaryCategory ?? "",
    city: profile.city ?? "",
    avatar: profile.avatar?.url ? { url: profile.avatar.url } : null,
    tagline: profile.tagline ?? "",
    bio: profile.bio ?? "",
    activePortfolioItems: portfolioCount,
    services,
    consents: {
      termsAt: consents.termsAt ?? null,
      privacyAt: consents.privacyAt ?? null,
      artistAgreementAt: consents.artistAgreementAt ?? null,
      adultConfirmedAt: consents.adultConfirmedAt ?? null,
      termsVersion: consents.termsVersion ?? "",
      privacyVersion: consents.privacyVersion ?? "",
      artistAgreementVersion: consents.artistAgreementVersion ?? "",
    },
    tattooHygieneConfirmedAt: profile.tattooHygieneConfirmedAt ?? null,
  };
}

async function loadOwnedProfile(user: AuthenticatedUser) {
  const [account, profile] = await Promise.all([
    UserModel.findOne({ _id: new Types.ObjectId(user.id), status: "active" }).lean().exec(),
    ArtistProfileModel.findOne({ userId: new Types.ObjectId(user.id) }).exec(),
  ]);
  if (!account) throw new DomainError("not_found", "Your account could not be found.");
  if (!account.roles.includes("artist")) throw new DomainError("forbidden", "Choose the artist role first.");
  if (!profile) throw new DomainError("not_found", "Your artist profile could not be found.");
  return { account, profile };
}

export async function getPublishGate(user: AuthenticatedUser, profile: Record<string, any>) {
  const [portfolioCount, services] = await Promise.all([
    PortfolioItemModel.countDocuments({ artistId: profile._id, status: "active" }).exec(),
    ServiceModel.find({ artistId: profile._id, isActive: true })
      .select("isActive basePricePaise")
      .lean()
      .exec() as Promise<PublishService[]>,
  ]);
  const account = await UserModel.findById(user.id).select("consents").lean().exec();
  return canPublish(toPublishInput(profile, (account?.consents ?? {}) as Record<string, any>, portfolioCount, services));
}

function slugBase(value: string): string {
  return value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

async function slugIsTaken(slug: string, ownerId: Types.ObjectId, now: Date): Promise<boolean> {
  const [profile, reservation] = await Promise.all([
    ArtistProfileModel.findOne({ slug, userId: trusted({ $ne: ownerId }) }).select("_id").lean().exec(),
    SlugReservationModel.findOne({
      slug,
      $or: [{ expiresAt: null }, { expiresAt: trusted({ $gt: now }) }],
    }).select("ownerId expiresAt").lean().exec(),
  ]);
  return Boolean(profile || (reservation && (reservation.expiresAt !== null || !reservation.ownerId.equals(ownerId))));
}

async function slugSuggestions(slug: string, city: string, ownerId: Types.ObjectId, now: Date): Promise<string[]> {
  const cityPart = slugBase(city).slice(0, 20);
  const candidates = [
    cityPart ? `${slug.slice(0, Math.max(3, 39 - cityPart.length))}-${cityPart}` : "",
    ...[2, 3, 4, 5].map((number) => `${slug.slice(0, 38)}-${number}`),
  ].filter((candidate, index, list) => (
    ARTIST_SLUG_PATTERN.test(candidate) && !RESERVED_ARTIST_SLUGS.has(candidate) && list.indexOf(candidate) === index
  ));
  const available: string[] = [];
  for (const candidate of candidates) {
    if (!await slugIsTaken(candidate, ownerId, now)) {
      available.push(candidate);
      if (available.length === 3) break;
    }
  }
  return available;
}

async function claimSlug(slug: string, ownerId: Types.ObjectId, profileId: Types.ObjectId, now: Date): Promise<void> {
  try {
    const existing = await SlugReservationModel.findOne({ slug }).lean().exec();
    if (existing) {
      if (existing.expiresAt && existing.expiresAt <= now) {
        await SlugReservationModel.deleteOne({ _id: existing._id }).exec();
      } else if (String(existing.ownerId) !== String(ownerId) || String(existing.profileId) !== String(profileId) || existing.expiresAt) {
        throw new DomainError("conflict", "That profile address is unavailable.");
      } else {
        return;
      }
    }
    await SlugReservationModel.create({ slug, ownerId, profileId, expiresAt: null });
  } catch (error) {
    if (error instanceof DomainError) throw error;
    if ((error as { code?: number }).code === 11000) {
      throw new DomainError("conflict", "That profile address is unavailable.");
    }
    throw error;
  }
}

async function reserveOldSlug(slug: string, ownerId: Types.ObjectId, profileId: Types.ObjectId, now: Date): Promise<void> {
  const expiresAt = new Date(now.getTime() + 90 * 24 * 60 * 60 * 1_000);
  try {
    const existing = await SlugReservationModel.findOne({ slug }).lean().exec();
    if (existing && existing.expiresAt && existing.expiresAt <= now) {
      await SlugReservationModel.deleteOne({ _id: existing._id }).exec();
    }
    if (existing && (!existing.expiresAt || existing.expiresAt > now)) {
      if (String(existing.ownerId) !== String(ownerId)) {
        throw new DomainError("conflict", "The current profile address cannot be reserved.");
      }
      await SlugReservationModel.updateOne(
        { _id: existing._id, ownerId },
        { $set: { profileId, expiresAt } },
      ).exec();
    } else {
      await SlugReservationModel.create({ slug, ownerId, profileId, expiresAt });
    }
  } catch (error) {
    if (error instanceof DomainError) throw error;
    if ((error as { code?: number }).code === 11000) {
      throw new DomainError("conflict", "The current profile address cannot be reserved.");
    }
    throw error;
  }
}

async function saveProfileImage(
  user: AuthenticatedUser,
  url: string,
  purpose: "avatar" | "cover",
) {
  if (!url) return { publicId: "", url: "" };
  const asset = await MediaAssetModel.findOne({
    ownerId: new Types.ObjectId(user.id),
    purpose,
    url,
    status: "linked",
    resourceType: "image",
  }).select("publicId url").lean().exec();
  if (!asset) throw new DomainError("forbidden", "Choose an image uploaded from your account.");
  return { publicId: asset.publicId, url: asset.url };
}

export async function getMyArtistProfile(user: AuthenticatedUser) {
  const { profile } = await loadOwnedProfile(user);
  const [services, portfolio, gate] = await Promise.all([
    ServiceModel.find({ artistId: profile._id, isActive: true }).sort({ createdAt: 1 }).lean().exec(),
    PortfolioItemModel.find({ artistId: profile._id, status: "active" }).sort({ order: 1 }).lean().exec(),
    getPublishGate(user, profile as unknown as Record<string, any>),
  ]);
  const prices = services.flatMap((service) => typeof service.basePricePaise === "number" ? [service.basePricePaise / 100] : []);
  return {
    id: asId(profile._id),
    ownerUserId: user.clerkUserId,
    slug: profile.slug,
    isSample: false,
    published: profile.status === "published",
    displayName: profile.displayName,
    tagline: profile.tagline,
    primaryCategory: profile.primaryCategory,
    secondaryCategories: profile.secondaryCategories,
    city: profile.city,
    state: profile.state,
    travelCities: profile.serviceCities,
    travelRadiusKm: profile.travelRadiusKm,
    workingMode: profile.travel === "remote" ? "remote" : profile.travel === "flexible" ? "both" : "on_site",
    artistFormat: profile.artistFormat ?? "solo",
    pricingMode: prices.length ? "starting_at" : "quote_required",
    startingPriceInr: prices.length ? Math.min(...prices) : null,
    priceMaxInr: prices.length ? Math.max(...prices) : null,
    experienceYears: profile.experienceYears,
    languages: profile.languages,
    bio: profile.bio,
    equipmentNotes: profile.equipmentNotes ?? "",
    unavailableDates: [],
    avatarUrl: profile.avatar?.url ?? "",
    avatarAlt: `${profile.displayName} profile`,
    coverUrl: profile.cover?.url ?? "",
    coverAlt: `${profile.displayName} cover`,
    socials: profile.socials,
    portfolio: portfolio.map((item) => ({
      id: asId(item._id),
      type: item.kind,
      title: item.title,
      caption: item.caption,
      mediaUrl: item.url,
      ...(item.externalVideoId ? { videoId: item.externalVideoId } : {}),
      ...(item.publicId ? { publicId: item.publicId } : {}),
      ...(item.posterUrl ? { posterUrl: item.posterUrl } : {}),
      ...(item.durationSec ? { durationSec: item.durationSec } : {}),
      bytes: item.bytes,
      featured: item.isCover,
      ownershipConfirmed: false,
    })),
    packages: services.map((service) => ({
      id: asId(service._id),
      title: service.title,
      description: service.description,
      category: service.category,
      format: "on_site",
      pricingMode: "starting_at",
      duration: service.durationMinutes ? `${service.durationMinutes} minutes` : service.unit.replace("per_", "per "),
      inclusions: service.inclusions,
      exclusions: [],
      priceInr: service.basePricePaise / 100,
    })),
    publishGate: gate,
    tattooHygieneConfirmedAt: profile.tattooHygieneConfirmedAt?.toISOString() ?? null,
    createdAt: profile.createdAt.toISOString(),
    updatedAt: profile.updatedAt.toISOString(),
  };
}

export async function saveArtistProfile(user: AuthenticatedUser, input: unknown, now = new Date()) {
  const parsed = profilePatchSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input", "The artist profile changes are invalid.");
  const { account, profile } = await loadOwnedProfile(user);
  const values = parsed.data;
  const profileRecord = profile as unknown as Record<string, any>;

  if (values.slug && values.slug !== profile.slug) {
    if (!isValidArtistSlug(values.slug)) throw new DomainError("invalid_input", "Use a 3–40 character address with lowercase letters, numbers, and hyphens.");
    if (profile.slugChangedAt && now.getTime() - profile.slugChangedAt.getTime() < 30 * 24 * 60 * 60 * 1_000) {
      throw new DomainError("conflict", "You can change your profile address once every 30 days.");
    }
    if (await slugIsTaken(values.slug, profile.userId as Types.ObjectId, now)) {
      throw new DomainError("conflict", `That profile address is taken. Try ${ (await slugSuggestions(values.slug, values.city ?? profile.city, profile.userId as Types.ObjectId, now))[0] ?? "another address" }.`);
    }
    await claimSlug(values.slug, profile.userId as Types.ObjectId, profile._id as Types.ObjectId, now);
    await reserveOldSlug(profile.slug, profile.userId as Types.ObjectId, profile._id as Types.ObjectId, now);
    profile.slug = values.slug;
    profile.slugChangedAt = now;
  }

  const textFields = ["displayName", "tagline", "bio", "city", "state", "equipmentNotes"] as const;
  for (const field of textFields) {
    if (values[field] !== undefined) profile.set(field, plainText(values[field]));
  }
  if (values.primaryCategory !== undefined) profile.primaryCategory = values.primaryCategory;
  if (values.secondaryCategories !== undefined) {
    profile.secondaryCategories = [...new Set(values.secondaryCategories.filter((value) => value !== profile.primaryCategory))].slice(0, 3);
  }
  if (values.serviceCities !== undefined) profile.serviceCities = [...new Set(values.serviceCities.map(plainText).filter(Boolean))];
  if (values.travel !== undefined) profile.travel = values.travel;
  if (values.travelRadiusKm !== undefined) profile.travelRadiusKm = values.travelRadiusKm;
  if (values.workingMode !== undefined) {
    profile.travel = values.workingMode === "remote" ? "remote" : values.workingMode === "both" ? "flexible" : "local";
  }
  if (values.artistFormat !== undefined) profile.artistFormat = values.artistFormat;
  if (values.languages !== undefined) profile.languages = [...new Set(values.languages.map(plainText).filter(Boolean))];
  if (values.experienceYears !== undefined) profile.experienceYears = values.experienceYears;
  if (values.socials !== undefined) profile.socials = normalizeSocials(values.socials);
  if (values.tattooHygieneConfirmed && profile.primaryCategory !== "tattoo-artists") {
    throw new DomainError("invalid_input", "Tattoo hygiene confirmation is only available for tattoo profiles.");
  }
  if (values.tattooHygieneConfirmed) profile.tattooHygieneConfirmedAt = profile.tattooHygieneConfirmedAt ?? now;

  const oldAvatar = profileRecord.avatar?.publicId;
  const oldCover = profileRecord.cover?.publicId;
  if (values.avatarUrl !== undefined) profile.avatar = await saveProfileImage(user, values.avatarUrl.trim(), "avatar");
  if (values.coverUrl !== undefined) profile.cover = await saveProfileImage(user, values.coverUrl.trim(), "cover");
  const orphaned = [oldAvatar !== profile.avatar?.publicId ? oldAvatar : "", oldCover !== profile.cover?.publicId ? oldCover : ""].filter(Boolean);

  const [portfolioCount, services] = await Promise.all([
    PortfolioItemModel.countDocuments({ artistId: profile._id, status: "active" }).exec(),
    ServiceModel.find({ artistId: profile._id, isActive: true }).select("isActive basePricePaise").lean().exec() as Promise<PublishService[]>,
  ]);
  const gate = canPublish(toPublishInput(profileRecord, account.consents as Record<string, any>, portfolioCount, services));
  if (profile.status === "published" && !gate.canPublish) {
    profile.status = "draft";
    profile.publishedAt = null;
  }
  await profile.save();
  if (orphaned.length) {
    await MediaAssetModel.updateMany(
      { ownerId: profile.userId, publicId: trusted({ $in: orphaned }), status: "linked" },
      { $set: { status: "orphan" } },
    ).exec();
  }
  return { saved: true, publishGate: gate };
}

export async function checkArtistSlug(user: AuthenticatedUser, input: { slug: string }, now = new Date()) {
  const parsed = slugCheckInputSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("invalid_input", "Enter a 3–40 character lowercase profile address.");
  const accountId = new Types.ObjectId(user.id);
  const currentProfile = await ArtistProfileModel.findOne({ userId: accountId }).select("_id slug city").lean().exec();
  const slug = parsed.data.slug;
  const reserved = RESERVED_ARTIST_SLUGS.has(slug);
  const taken = reserved || await slugIsTaken(slug, accountId, now);
  return {
    slug,
    available: !taken,
    suggestions: taken ? await slugSuggestions(slug, currentProfile?.city ?? "", accountId, now) : [],
    ...(currentProfile?.slug === slug ? { current: true } : {}),
  };
}

export function assertNotOnHold(profile: { staffHold?: unknown }): void {
  if (profile.staffHold) {
    throw new DomainError("forbidden", "Your profile is paused for review. Contact Cultgig support.");
  }
}

export async function publishArtistProfile(user: AuthenticatedUser) {
  const { profile } = await loadOwnedProfile(user);
  assertNotOnHold(profile);
  const gate = await getPublishGate(user, profile as unknown as Record<string, any>);
  if (!gate.canPublish) {
    throw new DomainError("invalid_input", `Your profile is missing: ${gate.missing.map((item) => item.item).join(", ")}.`);
  }
  profile.status = "published";
  profile.publishedAt = new Date();
  await profile.save();
  return { published: true, missing: [], publishGate: gate };
}

export async function unpublishArtistProfile(user: AuthenticatedUser) {
  const { profile } = await loadOwnedProfile(user);
  profile.status = "paused";
  profile.publishedAt = null;
  await profile.save();
  return { published: false };
}

export function responseSpeedLabel(medianReplyMinutes: number | null): string {
  if (medianReplyMinutes === null) return "Response time not yet available";
  if (medianReplyMinutes <= 60) return "Replies within an hour";
  if (medianReplyMinutes <= 240) return "Replies within a few hours";
  if (medianReplyMinutes <= 1_440) return "Replies the same day";
  return "Replies within a day";
}

/** The next 60 days the artist could take a booking on, from their rules, blocked dates and existing bookings. */
export function computeAvailableDates(input: {
  blockedDates: Parameters<typeof isDateBookable>[0]["blockedDates"];
  availability: { weekly?: { day: number; available: boolean }[]; leadTimeDays?: number; maxBookingsPerDay?: number } | null;
  bookings: { eventDate: string }[];
  start: string;
  now: Date;
}): string[] {
  const blocked = input.blockedDates;
  const bookedByDate = new Map<string, number>();
  for (const booking of input.bookings) {
    bookedByDate.set(booking.eventDate, (bookedByDate.get(booking.eventDate) ?? 0) + 1);
  }
  const rules = {
    weekly: input.availability?.weekly?.length
      ? input.availability.weekly
      : Array.from({ length: 7 }, (_, day) => ({ day, available: day >= 1 && day <= 5 })),
    leadTimeDays: input.availability?.leadTimeDays ?? 0,
    maxBookingsPerDay: input.availability?.maxBookingsPerDay ?? 1,
  };
  const availableDates: string[] = [];
  for (let offset = 0; offset < 60; offset += 1) {
    const key = addCalendarDays(input.start, offset);
    if (isDateBookable({
      date: key,
      now: input.now,
      rules,
      blockedDates: blocked,
      confirmedBookingsOnDate: bookedByDate.get(key) ?? 0,
    }).ok) {
      availableDates.push(key);
    }
  }
  return availableDates;
}

export async function getPublicArtist(
  user: AuthenticatedUser | null,
  input: { slug: string; cursor?: { createdAt: string; id: string }; limit?: number },
  now = new Date(),
) {
  const profile = await ArtistProfileModel.findOne({ slug: input.slug }).lean().exec();
  if (!profile || profile.status === "paused" || profile.status === "suspended") {
    throw new DomainError("not_found", "This artist profile isn't available.");
  }
  const ownerId = String(profile.userId);
  const viewerIsOwner = user?.id === ownerId;
  if (profile.status !== "published" && !viewerIsOwner) {
    throw new DomainError("not_found", "This artist profile isn't available.");
  }
  const activeOwner = await UserModel.findOne({ _id: profile.userId, status: "active" }).select("_id").lean().exec();
  if (!activeOwner) throw new DomainError("not_found", "This artist profile isn't available.");

  const start = istDateOnly(now);
  const end = addCalendarDays(start, 59);
  const [services, portfolio, blockedDates, availability, bookings, reviews] = await Promise.all([
    ServiceModel.find({ artistId: profile._id, isActive: true }).select("title basePricePaise inclusions").sort({ createdAt: 1 }).limit(50).lean().exec(),
    PortfolioItemModel.find({ artistId: profile._id, status: "active" }).select("kind url posterUrl durationSec title caption order isCover").sort({ order: 1 }).limit(50).lean().exec(),
    BlockedDateModel.find({ artistId: profile._id, date: trusted({ $gte: start, $lte: end }) }).select("date reason").lean().exec(),
    AvailabilityRuleModel.findOne({ artistId: profile._id }).select("weekly leadTimeDays maxBookingsPerDay").lean().exec(),
    BookingModel.find({
      artistId: profile.userId,
      status: trusted({ $in: ["awaiting_payment", "confirmed", "in_progress", "completion_pending"] }),
      eventDate: trusted({ $gte: start, $lte: end }),
    }).select("eventDate").lean().exec(),
    ReviewModel.find({ artistId: profile.userId, status: trusted({ $in: SHOWN_REVIEW_STATUSES }), ...reviewsAfter(input.cursor) })
      .select("rating text artistReply createdAt")
      .sort({ createdAt: -1, _id: -1 })
      .limit(Math.min(Math.max(input.limit ?? 10, 1), 20) + 1)
      .lean()
      .exec(),
  ]);

  const availableDates = computeAvailableDates({ blockedDates, availability, bookings, start, now });

  const reviewPage = reviews.slice(0, input.limit ?? 10);
  const lastReview = reviewPage.at(-1);
  const avatar = profile.avatar as { url?: string } | undefined;
  const cover = profile.cover as { url?: string } | undefined;
  const responseMinutes = profile.responseStats?.medianReplyMinutes ?? null;
  return {
    artist: {
      id: String(profile._id),
      slug: profile.slug,
      viewerIsOwner,
      displayName: profile.displayName,
      tagline: profile.tagline,
      bio: profile.bio,
      primaryCategory: profile.primaryCategory,
      secondaryCategories: profile.secondaryCategories,
      specialties: getPublicSpecialtyChips(profile.quickAnswers, profile.primaryCategory),
      eventSpecialtyChips: getPublicEventSpecialtyChips(profile.quickAnswers),
      city: profile.city,
      state: profile.state,
      travelCities: profile.serviceCities,
      travelRadiusKm: profile.travelRadiusKm ?? 0,
      workingMode: profile.travel === "remote" ? "remote" : profile.travel === "flexible" ? "both" : "on_site",
      artistFormat: profile.artistFormat ?? "solo",
      pricingMode: services.some((service) => service.basePricePaise > 0) ? "starting_at" : "quote_required",
      startingPriceInr: services.length ? Math.min(...services.map((service) => service.basePricePaise / 100)) : null,
      priceMaxInr: services.length ? Math.max(...services.map((service) => service.basePricePaise / 100)) : null,
      experienceYears: profile.experienceYears,
      languages: profile.languages,
      socials: profile.socials,
      equipmentNotes: profile.equipmentNotes ?? "",
      unavailableDates: blockedDates.map((item) => item.date),
      avatarUrl: avatar?.url ?? "",
      avatarAlt: `${profile.displayName} profile`,
      coverUrl: cover?.url ?? "",
      coverAlt: `${profile.displayName} cover`,
      portfolio: portfolio.map((item) => ({
        id: String(item._id),
        type: item.kind,
        title: item.title,
        caption: item.caption,
        mediaUrl: item.url,
        ...(item.externalVideoId ? { videoId: item.externalVideoId } : {}),
        ...(item.posterUrl ? { posterUrl: item.posterUrl } : {}),
        ...(item.durationSec ? { durationSec: item.durationSec } : {}),
        featured: item.isCover,
        ownershipConfirmed: false,
      })),
      packages: services.map((service) => ({
        id: String(service._id),
        title: service.title,
        description: "",
        category: profile.primaryCategory,
        format: "on_site",
        pricingMode: "starting_at",
        duration: "per event",
        inclusions: service.inclusions,
        exclusions: [],
        priceInr: service.basePricePaise / 100,
      })),
      ratingAvg: profile.ratingAvg,
      ratingCount: profile.ratingCount,
      responseSpeedLabel: responseSpeedLabel(responseMinutes),
      availableDates,
      createdAt: profile.createdAt.toISOString(),
      updatedAt: profile.updatedAt.toISOString(),
    },
    reviews: reviewPage.map((review) => ({
      id: String(review._id),
      reviewerName: "Verified client",
      rating: review.rating,
      text: review.text,
      reply: review.artistReply ?? "",
      createdAt: review.createdAt.toISOString(),
    })),
    nextCursor: reviews.length > reviewPage.length && lastReview
      ? { createdAt: lastReview.createdAt.toISOString(), id: String(lastReview._id) }
      : null,
  };
}

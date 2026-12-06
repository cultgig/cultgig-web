import { trusted } from "../../lib/db";
import { Types } from "mongoose";
import { z } from "zod";
import { ONBOARDING_CATEGORIES } from "../../../../src/domain/onboardingQuestions";
import type { ManagedService, ServiceInput } from "../../../../src/services/backend/types";
import { DomainError } from "../../lib/errors";
import { assertOwns } from "../../lib/ownership";
import type { AuthenticatedUser } from "../../middleware/auth";
import { ArtistProfileModel, BookingModel, ServiceModel } from "../../models/Marketplace";
import { recomputeArtistPricing } from "../search/pricing";

const objectId = z.string().regex(/^[a-f\d]{24}$/i);
const serviceFields = z.object({
  title: z.string().trim().min(3).max(60),
  description: z.string().trim().max(600).default(""),
  category: z.enum(ONBOARDING_CATEGORIES),
  basePricePaise: z.number().int().min(10_000).max(1_000_000_000),
  unit: z.enum(["per_event", "per_hour", "per_day", "per_piece"]),
  minHours: z.number().int().min(1).optional(),
  durationMinutes: z.number().int().min(1).max(1_440).optional(),
  inclusions: z.array(z.string().trim().min(1).max(80)).max(8).default([]),
  addOns: z.array(z.object({
    title: z.string().trim().min(3).max(60),
    pricePaise: z.number().int().min(10_000).max(1_000_000_000),
  }).strict()).max(6).default([]),
  travelFeePaise: z.number().int().min(0).max(1_000_000_000).default(0),
}).strict();

const validatedServiceFields = serviceFields.superRefine((service, context) => {
  if (service.unit === "per_hour" && (service.minHours === undefined || service.minHours < 1)) {
    context.addIssue({
      code: "custom",
      path: ["minHours"],
      message: "Add at least one minimum hour for hourly services.",
    });
  }
});

export const createServiceInput = validatedServiceFields.extend({
  advancePercent: z.unknown().optional(),
});

export const updateServiceInput = z.object({
  serviceId: objectId,
  patch: serviceFields.partial().extend({
    advancePercent: z.unknown().optional(),
  }).strict().refine((patch) => Object.keys(patch).length > 0),
}).strict();

export const toggleServiceInput = z.object({
  serviceId: objectId,
  isActive: z.boolean(),
}).strict();

export const deleteServiceInput = z.object({ serviceId: objectId }).strict();
export const listMyServicesInput = z.object({}).strict();

function mapService(service: {
  _id: Types.ObjectId;
  title: string;
  description: string;
  category: string;
  basePricePaise: number;
  unit: ManagedService["unit"];
  minHours?: number | null;
  durationMinutes?: number | null;
  inclusions: string[];
  addOns: { title: string; pricePaise: number }[];
  travelFeePaise: number;
  isActive: boolean;
}): ManagedService {
  return {
    id: service._id.toString(),
    title: service.title,
    description: service.description,
    category: service.category as ManagedService["category"],
    basePricePaise: service.basePricePaise,
    unit: service.unit,
    ...(typeof service.minHours === "number" ? { minHours: service.minHours } : {}),
    ...(typeof service.durationMinutes === "number" ? { durationMinutes: service.durationMinutes } : {}),
    inclusions: service.inclusions,
    addOns: service.addOns.map((addOn: { title: string; pricePaise: number }) => ({ title: addOn.title, pricePaise: addOn.pricePaise })),
    travelFeePaise: service.travelFeePaise,
    isActive: service.isActive,
  };
}

async function ownedProfile(user: AuthenticatedUser) {
  const profile = await ArtistProfileModel.findOne({
    userId: new Types.ObjectId(user.id),
  }).exec();
  if (!profile) throw new DomainError("not_found", "Your artist profile could not be found.");
  assertOwns({ ownerUserId: profile.userId }, user);
  return profile;
}

async function ownedService(serviceId: string, user: AuthenticatedUser) {
  const service = await ServiceModel.findById(serviceId).exec();
  if (!service) throw new DomainError("not_found", "This service could not be found.");
  const profile = await ArtistProfileModel.findById(service.artistId).exec();
  if (!profile) throw new DomainError("not_found", "This service could not be found.");
  assertOwns({ ownerUserId: profile.userId }, user);
  return { service, profile };
}

export async function listMyServices(user: AuthenticatedUser): Promise<ManagedService[]> {
  const profile = await ownedProfile(user);
  const services = await ServiceModel.find({ artistId: profile._id })
    .sort({ createdAt: 1, _id: 1 })
    .exec();
  return services.map(mapService);
}

export async function createService(
  user: AuthenticatedUser,
  input: z.output<typeof createServiceInput>,
): Promise<ManagedService> {
  const { advancePercent: _ignoredAdvance, ...fields } = input;
  const validated: ServiceInput = validatedServiceFields.parse(fields);
  const profile = await ownedProfile(user);
  const serviceCount = await ServiceModel.countDocuments({ artistId: profile._id }).exec();
  if (serviceCount >= 8) {
    throw new DomainError("invalid_input", "You can have up to eight services.");
  }
  const service = await ServiceModel.create({
    artistId: profile._id,
    ...validated,
    isActive: true,
  });
  await recomputeArtistPricing(profile._id);
  return mapService(service);
}

export async function updateService(
  user: AuthenticatedUser,
  serviceId: string,
  patch: Partial<ServiceInput> & { advancePercent?: unknown },
): Promise<ManagedService> {
  const { service, profile } = await ownedService(serviceId, user);
  const { advancePercent: _ignoredAdvance, ...editable } = patch;
  const merged = {
    title: service.title,
    description: service.description,
    category: service.category,
    basePricePaise: service.basePricePaise,
    unit: service.unit,
    ...(service.minHours == null ? {} : { minHours: service.minHours }),
    ...(service.durationMinutes == null ? {} : { durationMinutes: service.durationMinutes }),
    inclusions: service.inclusions,
    addOns: service.addOns.map((addOn: { title: string; pricePaise: number }) => ({ title: addOn.title, pricePaise: addOn.pricePaise })),
    travelFeePaise: service.travelFeePaise,
    ...editable,
  };
  service.set(validatedServiceFields.parse(merged));
  await service.save();
  await recomputeArtistPricing(profile._id);
  return mapService(service);
}

export async function toggleService(
  user: AuthenticatedUser,
  serviceId: string,
  isActive: boolean,
): Promise<ManagedService> {
  const { service, profile } = await ownedService(serviceId, user);
  service.isActive = isActive;
  await service.save();
  await recomputeArtistPricing(profile._id);
  return mapService(service);
}

const LIVE_BOOKING_STATUSES = [
  "inquiry",
  "proposal_received",
  "negotiating",
  "offer_accepted",
  "awaiting_payment",
  "confirmed",
  "in_progress",
  "completion_pending",
] as const;

export async function deleteService(
  user: AuthenticatedUser,
  serviceId: string,
): Promise<{ deactivated: boolean }> {
  const { service, profile } = await ownedService(serviceId, user);
  const liveBooking = await BookingModel.exists({
    serviceId: service._id,
    status: trusted({ $in: LIVE_BOOKING_STATUSES }),
  });
  if (liveBooking) {
    service.isActive = false;
    await service.save();
    await recomputeArtistPricing(profile._id);
    return { deactivated: true };
  }
  await ServiceModel.deleteOne({ _id: service._id }).exec();
  await recomputeArtistPricing(profile._id);
  return { deactivated: false };
}

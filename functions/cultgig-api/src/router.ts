import { z } from "zod";
import { DomainError, isDomainError, type DomainErrorCode } from "./_shared/domain/errors";
import { indianCities } from "./_shared/domain/locations";
import type { Database } from "./db";
import {
  now,
  rateLimit,
  requireUser,
  type UserDocument,
} from "./helpers";
import { bootstrapUserAccount, getViewerAccount } from "./accounts";
import { createSnapshot } from "./snapshot";

type AuthRequirement = "public" | "user" | "artist" | "client";

interface ActionContext {
  db: Database;
  now: () => string;
  userId: string | null;
  user: UserDocument | null;
  payload: unknown;
}

interface ActionDefinition {
  auth: AuthRequirement;
  schema: z.ZodType;
  handler: (context: ActionContext) => Promise<unknown>;
  allowMissingUser?: boolean;
}

export interface RouterDependencies {
  db: Database;
  now: () => string;
  rateLimit: (key: string, max: number, windowSeconds: number) => Promise<void>;
  log: (event: Record<string, unknown>) => void;
}

export type FunctionResult =
  | { ok: true; data: unknown }
  | { ok: false; code: DomainErrorCode; message: string };

const requestSchema = z.object({
  action: z.string().min(1).max(100),
  payload: z.record(z.string(), z.unknown()),
}).strict();

const emptyPayload = z.object({}).strict();
const indianPhoneSchema = z.string().trim().max(16).refine(
  (value) => !value || /^(?:\+91)?[6-9]\d{9}$/.test(value.replace(/[\s-]/g, "")),
  "Enter a valid Indian phone number.",
);
const supportTicketPayload = z.object({
  issueType: z.enum([
    "booking_issue",
    "cancellation_refund",
    "artist_safety",
    "account_help",
    "partnership",
    "dispute",
  ]),
  bookingReference: z.string().max(128).optional(),
  name: z.string().min(1).max(128),
  email: z.string().email().max(320),
  message: z.string().min(1).max(4000),
}).strict();
const artistSearchPayload = z.object({
  query: z.string().max(200).optional(),
  category: z.string().max(128).optional(),
  city: z.string().max(128).optional(),
  limit: z.number().int().min(1).max(50).optional(),
}).strict();
const marketplaceRoleSchema = z.enum(["artist", "client"]);
const rolePayload = z.object({ role: marketplaceRoleSchema }).strict();
const bootstrapUserPayload = z.object({ roleHint: marketplaceRoleSchema.optional() }).strict();
const updateAccountPayload = z.object({
  displayName: z.string().trim().min(2).max(60).optional(),
  phone: indianPhoneSchema.optional(),
  city: z.enum(indianCities).or(z.literal("")).optional(),
  avatarUrl: z.string().trim().max(512).optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

const servicePackageSchema = z.object({
  id: z.string().min(1).max(128),
  title: z.string().max(128),
  description: z.string().max(2_000),
  category: z.string().min(1).max(128),
  format: z.enum(["on_site", "remote", "both"]),
  pricingMode: z.enum(["starting_at", "range", "fixed_package", "quote_required"]),
  duration: z.string().max(128),
  inclusions: z.array(z.string().max(512)),
  exclusions: z.array(z.string().max(512)),
  priceInr: z.number().int().nullable(),
}).strict();
const portfolioItemSchema = z.object({
  id: z.string().min(1).max(128),
  type: z.enum(["image", "audio", "video"]),
  title: z.string().max(128),
  caption: z.string().max(1_000),
  mediaUrl: z.string().max(1_024),
  featured: z.boolean(),
  ownershipConfirmed: z.boolean(),
}).strict();
const artistOnboardingPayload = z.object({
  input: z.object({
    personal: z.object({
      displayName: z.string().trim().max(60),
      phone: indianPhoneSchema,
      city: z.enum(indianCities).or(z.literal("")),
      avatarUrl: z.string().max(512),
    }).strict(),
    identity: z.object({
      displayName: z.string().max(128),
      primaryCategory: z.string().min(1).max(128),
      secondaryCategories: z.array(z.string().max(128)),
      artistFormat: z.enum(["solo", "group"]),
      experienceYears: z.number().int().min(0).max(60),
      languages: z.array(z.string().max(64)),
      bio: z.string().max(4_000),
      tagline: z.string().max(160),
    }).strict(),
    services: z.array(servicePackageSchema),
    portfolio: z.array(portfolioItemSchema),
    availability: z.object({
      unavailableDates: z.array(z.string().max(10)),
      travelRadiusKm: z.number().int().min(0).max(1_000),
      travelCities: z.array(z.string().max(64)),
      workingMode: z.enum(["on_site", "remote", "both"]),
      equipmentNotes: z.string().max(1_000),
    }).strict(),
  }).strict(),
  complete: z.boolean(),
}).strict().superRefine(({ input, complete }, context) => {
  if (!complete) return;
  if (input.personal.displayName.trim().length < 2) {
    context.addIssue({ code: "custom", path: ["input", "personal", "displayName"], message: "Enter your name." });
  }
  if (!indianCities.includes(input.personal.city as (typeof indianCities)[number])) {
    context.addIssue({ code: "custom", path: ["input", "personal", "city"], message: "Choose a supported city." });
  }
  if (input.identity.displayName.trim().length < 2) {
    context.addIssue({ code: "custom", path: ["input", "identity", "displayName"], message: "Add your artist or team name." });
  }
  if (input.identity.tagline.trim().length < 10) {
    context.addIssue({ code: "custom", path: ["input", "identity", "tagline"], message: "Add a tagline of at least 10 characters." });
  }
  if (input.identity.bio.trim().length < 40) {
    context.addIssue({ code: "custom", path: ["input", "identity", "bio"], message: "Write a bio of at least 40 characters." });
  }
  if (input.identity.languages.length === 0) {
    context.addIssue({ code: "custom", path: ["input", "identity", "languages"], message: "Choose at least one language." });
  }
  if (input.services.length === 0) {
    context.addIssue({ code: "custom", path: ["input", "services"], message: "Add at least one service." });
  }
});

const notImplemented = async (): Promise<never> => {
  throw new DomainError("not_configured", "This action is not available yet.");
};

export const actionRegistry: Record<string, ActionDefinition> = {
  snapshot: {
    auth: "public",
    schema: emptyPayload,
    handler: ({ db, userId }) => createSnapshot({ db, userId }),
  },
  ping: {
    auth: "user",
    schema: emptyPayload,
    handler: async ({ userId }) => ({ userId }),
  },
  getViewer: {
    auth: "user",
    schema: emptyPayload,
    allowMissingUser: true,
    handler: async ({ db, userId, user }) => getViewerAccount(db, userId!, user),
  },
  bootstrapUser: {
    auth: "user",
    schema: bootstrapUserPayload,
    allowMissingUser: true,
    handler: async ({ db, userId, now: clock, payload }) => {
      const { roleHint } = bootstrapUserPayload.parse(payload);
      return bootstrapUserAccount(db, userId!, roleHint, clock());
    },
  },
  setActiveRole: {
    auth: "user",
    schema: rolePayload,
    handler: async ({ db, userId, user, payload, now: clock }) => {
      const { role } = rolePayload.parse(payload);
      const roles = Array.isArray(user?.roles) ? user.roles : [];
      if (!roles.includes(role)) throw new DomainError("forbidden", "You haven't enabled that role.");
      await db.updateRow("users", userId!, { activeRole: role, updatedAt: clock() });
    },
  },
  addRole: {
    auth: "user",
    schema: rolePayload,
    handler: async ({ db, userId, user, payload, now: clock }) => {
      const { role } = rolePayload.parse(payload);
      const roles = Array.isArray(user?.roles)
        ? user.roles.filter((item): item is "artist" | "client" => item === "artist" || item === "client")
        : [];
      const alreadyHasRole = roles.includes(role);
      if (!alreadyHasRole && roles.length >= 2) {
        throw new DomainError("forbidden", "This account already has both marketplace roles.");
      }
      await db.updateRow("users", userId!, {
        roles: alreadyHasRole ? roles : [...roles, role],
        activeRole: role,
        ...(!alreadyHasRole ? { [role === "artist" ? "onboardingArtist" : "onboardingClient"]: "not_started" } : {}),
        updatedAt: clock(),
      });
    },
  },
  updateAccount: {
    auth: "user",
    schema: updateAccountPayload,
    handler: async ({ db, userId, payload, now: clock }) => {
      const patch = updateAccountPayload.parse(payload);
      await db.updateRow("users", userId!, { ...patch, updatedAt: clock() });
    },
  },
  saveArtistOnboarding: {
    auth: "user",
    schema: artistOnboardingPayload,
    handler: async ({ db, userId, user, payload, now: clock }) => {
      const { input, complete } = artistOnboardingPayload.parse(payload);
      const roles = Array.isArray(user?.roles) ? user.roles : [];
      if (!roles.includes("artist")) throw new DomainError("forbidden", "Add the artist role before setting up an artist profile.");
      await db.updateRow("users", userId!, {
        ...(input.personal.displayName.trim().length >= 2 ? { displayName: input.personal.displayName.trim() } : {}),
        phone: input.personal.phone.trim(),
        city: input.personal.city.trim(),
        avatarUrl: input.personal.avatarUrl,
        onboardingArtist: complete ? "complete" : "draft",
        updatedAt: clock(),
      });
    },
  },
  publicSnapshot: {
    auth: "public",
    schema: emptyPayload,
    handler: notImplemented,
  },
  publicArtistSearch: {
    auth: "public",
    schema: artistSearchPayload,
    handler: notImplemented,
  },
  createSupportTicket: {
    auth: "public",
    schema: supportTicketPayload,
    handler: notImplemented,
  },
};

const actionRateLimits: Record<string, { max: number; windowSeconds: number }> = {
  ping: { max: 60, windowSeconds: 60 },
  createSupportTicket: { max: 5, windowSeconds: 3_600 },
};

const invalidInput = (message: string): FunctionResult => ({
  ok: false,
  code: "invalid_input",
  message,
});

export function createRouterDependencies(
  db: Database,
  log: RouterDependencies["log"] = () => undefined,
  clock: () => string = now,
): RouterDependencies {
  return {
    db,
    now: clock,
    log,
    rateLimit: (key, max, windowSeconds) => rateLimit(key, max, windowSeconds, db, clock),
  };
}

function isMarketplaceRole(role: AuthRequirement): role is "artist" | "client" {
  return role === "artist" || role === "client";
}

export function mapActionError(
  error: unknown,
  action: string,
  log: RouterDependencies["log"],
): FunctionResult {
  if (isDomainError(error)) {
    log({ level: "warn", event: "action_rejected", action, code: error.code });
    return { ok: false, code: error.code, message: error.message };
  }

  const stack = error instanceof Error ? error.stack?.split("\n").slice(1).join("\n") : undefined;
  log({
    level: "error",
    event: "action_failed",
    action,
    errorName: error instanceof Error ? error.name : "UnknownError",
    ...(stack ? { stack } : {}),
  });
  return {
    ok: false,
    code: "conflict",
    message: "Something went wrong. Please try again.",
  };
}

export async function routeRequest(
  body: unknown,
  callerUserId: string | null,
  dependencies: RouterDependencies,
): Promise<FunctionResult> {
  const request = requestSchema.safeParse(body);
  if (!request.success) return invalidInput("The request body is invalid.");

  const actionName = request.data.action;
  if (!Object.hasOwn(actionRegistry, actionName)) {
    return invalidInput("Unknown action.");
  }
  const action = actionRegistry[actionName]!;
  const payload = action.schema.safeParse(request.data.payload);
  if (!payload.success) return invalidInput("The action payload is invalid.");

  const safeActionName = actionName;
  try {
    const userId = callerUserId?.trim() || null;
    let user: UserDocument | null = null;
    if (action.auth !== "public") {
      if (!userId) throw new DomainError("unauthenticated", "Sign in to continue.");
      try {
        user = await requireUser(userId, dependencies.db);
      } catch (error) {
        if (!action.allowMissingUser || !isDomainError(error) || error.code !== "not_found") throw error;
      }
      if (user && isMarketplaceRole(action.auth)) {
        const roles = Array.isArray(user.roles) ? user.roles : [];
        if (!roles.includes(action.auth) || user.activeRole !== action.auth) {
          throw new DomainError("forbidden", `Switch to your ${action.auth} role to continue.`);
        }
      }
    }

    const limit = actionRateLimits[actionName];
    if (limit) {
      await dependencies.rateLimit(
        `${actionName}:${userId ?? "anonymous"}`,
        limit.max,
        limit.windowSeconds,
      );
    }

    const data = await action.handler({
      db: dependencies.db,
      now: dependencies.now,
      userId,
      user,
      payload: payload.data,
    });
    dependencies.log({ level: "info", event: "action_completed", action: safeActionName });
    return { ok: true, data };
  } catch (error) {
    return mapActionError(error, safeActionName, dependencies.log);
  }
}

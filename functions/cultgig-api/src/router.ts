import { z } from "zod";
import { DomainError, isDomainError, type DomainErrorCode } from "./_shared/domain/errors";
import type { Database } from "./db";
import {
  now,
  rateLimit,
  requireUser,
  type UserDocument,
} from "./helpers";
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
      user = await requireUser(userId, dependencies.db);
      if (isMarketplaceRole(action.auth)) {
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

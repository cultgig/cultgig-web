import { UNAVAILABLE_MESSAGE } from "../../../src/domain/freeLimits";
import { NOT_MODIFIED } from "../modules/artistProfile/publicProfile";
import { env } from "../config/env";
import { isDatabaseUnavailable, RETRY_AFTER_SECONDS } from "../lib/unavailable";
import { maintenanceError } from "../middleware/maintenance";
import { Router } from "express";
import { z } from "zod";
import { DomainError, isDomainError } from "../lib/errors";
import { HTTP_STATUS_BY_DOMAIN_CODE } from "../lib/http";
import { logger } from "../lib/logger";
import { assertNotSuspended, clerkUserDeleter, getAuthenticatedUserId, requireUser } from "../middleware/auth";
import { requestIdOf } from "../middleware/errorHandler";
import { clearPublicAvailabilityCache } from "../modules/availability/actions";
import { invalidateDashboard } from "../modules/dashboard/cache";
import { confirmMediaUpload } from "../modules/media/actions";
import { paymentGatewayForRequest } from "../modules/payments/gateway";
import { mediaAdapterForRequest } from "../routes/media";
import { actionRegistry, isActionAllowed } from "./registry";
import type { AuthenticatedUser } from "../middleware/auth";

const requestSchema = z.object({
  action: z.string().trim().min(1).max(100),
  input: z.unknown(),
}).strict();

interface RateWindow {
  startedAt: number;
  requests: number;
  writes: number;
}

const rateWindows = new Map<string, RateWindow>();
const WINDOW_MS = 60_000;

function consumeRateLimit(key: string, write: boolean, now = Date.now()): boolean {
  if (rateWindows.size > 10_000) {
    for (const [entryKey, window] of rateWindows) {
      if (now - window.startedAt >= WINDOW_MS) rateWindows.delete(entryKey);
    }
  }

  const current = rateWindows.get(key);
  const window = !current || now - current.startedAt >= WINDOW_MS
    ? { startedAt: now, requests: 0, writes: 0 }
    : current;
  if (window.requests >= 120 || (write && window.writes >= 20)) return false;
  window.requests += 1;
  if (write) window.writes += 1;
  rateWindows.set(key, window);
  return true;
}

const HOUR_MS = 3_600_000;
const hourWindows = new Map<string, { startedAt: number; requests: number }>();
const minuteWindows = new Map<string, { startedAt: number; requests: number }>();

function consumeWindowLimit(windows: Map<string, { startedAt: number; requests: number }>, windowMs: number, key: string, limit: number, now = Date.now()): boolean {
  if (windows.size > 10_000) {
    for (const [entryKey, window] of windows) {
      if (now - window.startedAt >= windowMs) windows.delete(entryKey);
    }
  }
  const current = windows.get(key);
  const window = !current || now - current.startedAt >= windowMs ? { startedAt: now, requests: 0 } : current;
  if (window.requests >= limit) return false;
  window.requests += 1;
  windows.set(key, window);
  return true;
}

const consumeHourlyLimit = (key: string, limit: number) => consumeWindowLimit(hourWindows, HOUR_MS, key, limit);
const consumeAnonymousMinuteLimit = (key: string, limit: number) => consumeWindowLimit(minuteWindows, WINDOW_MS, key, limit);

export function resetRpcRateLimitsForTests(): void {
  rateWindows.clear();
  hourWindows.clear();
  minuteWindows.clear();
}

export const rpcRouter = Router();

rpcRouter.post("/", async (request, response) => {
  const startedAt = Date.now();
  let actionName = "invalid";
  let user: AuthenticatedUser | null = null;
  let outcome = "error";
  let status = 500;
  let body: Record<string, unknown> = {
    ok: false,
    error: { code: "internal_error", message: "Something went wrong. Please try again." },
  };

  try {
    const parsedRequest = requestSchema.safeParse(request.body);
    if (!parsedRequest.success) throw new DomainError("invalid_input", "The action request is invalid.");

    actionName = parsedRequest.data.action;
    const action = actionRegistry[actionName];
    if (!action) throw new DomainError("invalid_input", "Unknown action.");

    const clerkUserId = getAuthenticatedUserId(request);
    const parsedInput = action.input.safeParse(parsedRequest.data.input);
    const invalidInput = new DomainError("invalid_input", "The action input is invalid.");
    if (!parsedInput.success) {
      // A suspended account hears "forbidden" whatever it sends; a bad request creates no account.
      await assertNotSuspended(clerkUserId);
      throw invalidInput;
    }
    if (!action.roles.includes("public") || clerkUserId) {
      user = await requireUser(request);
    }
    if (!isActionAllowed(action, user)) {
      throw new DomainError("forbidden", "You don't have permission to use this action.");
    }

    const rateKey = user ? `user:${user.id}` : `ip:${request.ip || "unknown"}`;
    if (!consumeRateLimit(rateKey, action.write)
      || (action.limitPerHour && !consumeHourlyLimit(`${action.name}:${rateKey}`, action.limitPerHour))
      || (!user && action.anonymousLimitPerMinute && !consumeAnonymousMinuteLimit(`${action.name}:${rateKey}`, action.anonymousLimitPerMinute))) {
      status = 429;
      outcome = "rate_limited";
      body = { ok: false, error: { code: "rate_limited", message: "Too many requests. Try again shortly." } };
    } else {
      if (action.write && env.MAINTENANCE_MODE) throw maintenanceError();
      // The caller's own writes always show up on their next dashboard load.
      const writer = action.write ? user : null;
      const conditional = { ifNoneMatch: request.get("if-none-match") ?? null, etag: undefined as string | undefined };
      const data = await action.handler({
        conditional,
        userId: user?.clerkUserId ?? clerkUserId,
        mongoUserId: user?.id ?? null,
        roles: user?.roles ?? [],
        user,
        deleteClerkUser: clerkUserDeleter(request),
        paymentGateway: paymentGatewayForRequest(request),
        mediaAdapter: mediaAdapterForRequest(request),
        confirmMedia: async (publicId) => {
          if (!user) throw new DomainError("unauthenticated", "Sign in to continue.");
          return confirmMediaUpload(user, publicId, mediaAdapterForRequest(request));
        },
      }, parsedInput.data).finally(() => {
        if (writer) invalidateDashboard(writer.id);
        if (action.write) clearPublicAvailabilityCache();
      });
      if (conditional.etag) response.set("ETag", conditional.etag);
      if (data === NOT_MODIFIED) {
        status = 304;
        outcome = "not_modified";
        body = { ok: true };
      } else {
        status = 200;
        outcome = "success";
        body = { ok: true, data };
      }
    }
  } catch (error) {
    if (isDatabaseUnavailable(error)) {
      status = 503;
      outcome = "unavailable";
      body = { ok: false, error: { code: "unavailable", message: UNAVAILABLE_MESSAGE } };
    } else if (isDomainError(error)) {
      status = HTTP_STATUS_BY_DOMAIN_CODE[error.code];
      outcome = error.code === "forbidden" ? "denied" : error.code;
      body = { ok: false, error: { code: error.code, message: error.message } };
    } else if (error instanceof z.ZodError) {
      status = 400;
      outcome = "invalid_input";
      body = { ok: false, error: { code: "invalid_input", message: "The action input is invalid." } };
    } else {
      status = 500;
      outcome = "error";
      logger.error({ requestId: requestIdOf(request), action: actionName, errorName: error instanceof Error ? error.name : "UnknownError" }, "Action failed");
      body = { ok: false, error: { code: "internal_error", message: "Something went wrong. Please try again." } };
    }
  } finally {
    logger.info({
      requestId: requestIdOf(request),
      action: actionName,
      userId: user?.id ?? null,
      durationMs: Date.now() - startedAt,
      outcome,
    });
  }

  const code = (body.error as { code?: unknown } | undefined)?.code;
  if (code === "unavailable" || code === "maintenance") response.set("Retry-After", String(RETRY_AFTER_SECONDS[code]));
  if (status === 304) {
    response.status(304).end();
    return;
  }
  response.status(status).json(body.ok ? body : { ...body, requestId: requestIdOf(request) });
});

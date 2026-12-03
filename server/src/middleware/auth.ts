import { clerkMiddleware, getAuth } from "@clerk/express";
import type { Request, RequestHandler } from "express";
import { env } from "../config/env";
import { DomainError } from "../lib/errors";

export const clerkAuthMiddleware: RequestHandler =
  env.CLERK_SECRET_KEY && env.CLERK_PUBLISHABLE_KEY
    ? clerkMiddleware()
    : (_req, _res, next) => next();

export function getAuthenticatedUserId(request: Request): string | null {
  if (!env.CLERK_SECRET_KEY || !env.CLERK_PUBLISHABLE_KEY) return null;
  return getAuth(request).userId;
}

export function requireAuthenticatedUser(request: Request): string {
  const userId = getAuthenticatedUserId(request);
  if (!userId) throw new DomainError("unauthenticated", "Sign in to continue.");
  return userId;
}

import { clerkClient, clerkMiddleware, getAuth } from "@clerk/express";
import type { Request, RequestHandler } from "express";
import { env } from "../config/env";
import { DomainError } from "../lib/errors";
import { UserModel } from "../models/User";
import { trusted } from "../lib/db";

export type MarketplaceRole = "artist" | "client";
export type UserStatus = "active" | "suspended" | "deleted" | "deactivated";

export interface AuthenticatedUser {
  id: string;
  clerkUserId: string;
  roles: MarketplaceRole[];
  activeRole: MarketplaceRole | null;
  status: UserStatus;
  isAdmin: boolean;
}

export interface ClerkUserData {
  email: string;
  name: string;
  imageUrl: string;
}

export interface AuthDependencies {
  getSessionUserId?: (request: Request) => string | null;
  getClerkUser?: (clerkUserId: string) => Promise<ClerkUserData>;
  deleteClerkUser?: (clerkUserId: string) => Promise<void>;
}

/** A session token minted for any other site (its `azp` claim) is refused. */
export const CLERK_OPTIONS = { authorizedParties: env.CORS_ORIGINS };

export const clerkAuthMiddleware: RequestHandler =
  env.CLERK_SECRET_KEY && env.CLERK_PUBLISHABLE_KEY
    ? clerkMiddleware(CLERK_OPTIONS)
    : (_request, _response, next) => next();

/** Tokens are accepted in the Authorization header only: never a cookie or the address. */
export function hasBearerToken(request: Request): boolean {
  return /^Bearer \S+$/.test(request.get("authorization") ?? "");
}

export function getAuthenticatedUserId(request: Request): string | null {
  if (!hasBearerToken(request)) return null;
  const dependencies = request.app.locals.authDependencies as AuthDependencies | undefined;
  if (dependencies?.getSessionUserId) return dependencies.getSessionUserId(request);
  if (!env.CLERK_SECRET_KEY || !env.CLERK_PUBLISHABLE_KEY) return null;
  return getAuth(request).userId;
}

function defaultClerkUserData(clerkUserId: string): Promise<ClerkUserData> {
  return clerkClient.users.getUser(clerkUserId).then((user) => {
    const primaryEmail = user.emailAddresses.find((email) => email.id === user.primaryEmailAddressId)?.emailAddress;
    const email = primaryEmail ?? user.emailAddresses[0]?.emailAddress ?? "";
    const name = user.fullName?.trim() || user.username?.trim() || "Cultgig user";
    return { email, name, imageUrl: user.imageUrl ?? "" };
  });
}

function toAuthenticatedUser(user: {
  _id: { toString(): string };
  clerkUserId: string;
  roles: string[];
  activeRole: MarketplaceRole | null;
  status: UserStatus;
}): AuthenticatedUser {
  return {
    id: user._id.toString(),
    clerkUserId: user.clerkUserId,
    roles: user.roles.filter((role): role is MarketplaceRole => role === "artist" || role === "client"),
    activeRole: user.activeRole,
    status: user.status,
    isAdmin: env.ADMIN_USER_IDS.includes(user.clerkUserId),
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

const inactive = () => new DomainError("forbidden", "This account is not active.");

/** For paths that fail before the account is loaded. Never creates one. */
export async function assertNotSuspended(clerkUserId: string | null): Promise<void> {
  if (clerkUserId && await UserModel.exists({ clerkUserId, status: trusted({ $ne: "active" }) })) throw inactive();
}

export async function requireUser(request: Request): Promise<AuthenticatedUser> {
  if (request.user) return request.user;
  const clerkUserId = getAuthenticatedUserId(request);
  if (!clerkUserId) throw new DomainError("unauthenticated", "Sign in to continue.");

  const dependencies = request.app.locals.authDependencies as AuthDependencies | undefined;
  let user = await UserModel.findOne({ clerkUserId }).exec();
  if (!user) {
    const clerkUser = await (dependencies?.getClerkUser ?? defaultClerkUserData)(clerkUserId);
    try {
      user = await UserModel.findOneAndUpdate(
        { clerkUserId },
        {
          $setOnInsert: {
            clerkUserId,
            email: clerkUser.email,
            name: clerkUser.name,
            avatarUrl: clerkUser.imageUrl,
            roles: [],
            status: "active",
          },
        },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true, runValidators: true },
      ).exec();
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      user = await UserModel.findOne({ clerkUserId }).exec();
      if (!user) throw error;
    }
  }

  if (!user) throw new DomainError("conflict", "Your account could not be loaded.");
  // Their Clerk session still exists; an admin revokes it in Clerk (docs/SECURITY.md).
  if (user.status !== "active") throw inactive();

  const authenticatedUser = toAuthenticatedUser(user);
  request.user = authenticatedUser;
  return authenticatedUser;
}

export function clerkUserDeleter(request: Request): (clerkUserId: string) => Promise<void> {
  const dependencies = request.app.locals.authDependencies as AuthDependencies | undefined;
  return dependencies?.deleteClerkUser ?? (async (clerkUserId) => {
    await clerkClient.users.deleteUser(clerkUserId);
  });
}

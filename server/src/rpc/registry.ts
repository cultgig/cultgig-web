import { z } from "zod";
import { DomainError } from "../lib/errors";
import { buildSnapshot } from "../modules/snapshot";
import { acceptTerms, addRole, deleteAccount, me } from "../modules/auth/actions";
import type { AuthenticatedUser, MarketplaceRole } from "../middleware/auth";

const addRoleSchema = z.object({ role: z.enum(["artist", "client"]) });
const acceptTermsSchema = z.object({
  termsVersion: z.string().trim().min(1).max(40),
  privacyVersion: z.string().trim().min(1).max(40),
}).strict();

function requireContextUser(user: AuthenticatedUser | null): AuthenticatedUser {
  if (!user) throw new DomainError("unauthenticated", "Sign in to continue.");
  return user;
}

export interface RpcContext {
  userId: string | null;
  roles: readonly MarketplaceRole[];
  user: AuthenticatedUser | null;
  deleteClerkUser: (clerkUserId: string) => Promise<void>;
}

export interface RpcAction {
  schema: z.ZodType;
  auth?: boolean;
  roles: readonly MarketplaceRole[];
  handler: (context: RpcContext, payload: unknown) => Promise<unknown>;
}

export const actionRegistry: Record<string, RpcAction> = {
  snapshot: {
    schema: z.object({}).strict(),
    roles: [],
    handler: async ({ userId }) => buildSnapshot(userId),
  },
  me: {
    schema: z.object({}).strict(),
    auth: true,
    roles: [],
    handler: async ({ user }) => me(requireContextUser(user)),
  },
  addRole: {
    schema: addRoleSchema,
    auth: true,
    roles: [],
    handler: async ({ user }, payload) => addRole(requireContextUser(user), addRoleSchema.parse(payload).role),
  },
  acceptTerms: {
    schema: acceptTermsSchema,
    auth: true,
    roles: [],
    handler: async ({ user }, payload) => acceptTerms(requireContextUser(user), acceptTermsSchema.parse(payload)),
  },
  deleteAccount: {
    schema: z.object({}).strict(),
    auth: true,
    roles: [],
    handler: async ({ user, deleteClerkUser }) => deleteAccount(requireContextUser(user), deleteClerkUser),
  },
};

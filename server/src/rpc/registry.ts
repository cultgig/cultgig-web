import { z } from "zod";
import { buildSnapshot } from "../modules/snapshot";

export type MarketplaceRole = "artist" | "client";

export interface RpcContext {
  userId: string | null;
  roles: readonly MarketplaceRole[];
}

export interface RpcAction {
  schema: z.ZodType;
  roles: readonly MarketplaceRole[];
  handler: (context: RpcContext, payload: unknown) => Promise<unknown>;
}

export const actionRegistry: Record<string, RpcAction> = {
  snapshot: {
    schema: z.object({}).strict(),
    roles: [],
    handler: async ({ userId }) => buildSnapshot(userId),
  },
};

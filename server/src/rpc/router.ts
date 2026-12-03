import { Router } from "express";
import { z } from "zod";
import { DomainError } from "../lib/errors";
import { actionRegistry } from "./registry";
import { getAuthenticatedUserId } from "../middleware/auth";
import { UserModel } from "../models/User";

const requestSchema = z.object({
  action: z.string().min(1).max(100),
  payload: z.unknown().optional().default({}),
}).strict();

export const rpcRouter = Router();

rpcRouter.post("/", async (request, _response, next) => {
  let actionName = "invalid";
  try {
    const parsedRequest = requestSchema.safeParse(request.body);
    if (!parsedRequest.success) throw new DomainError("invalid_input", "The action request is invalid.");
    actionName = parsedRequest.data.action;
    const action = actionRegistry[actionName];
    if (!action) throw new DomainError("invalid_input", "Unknown action.");
    const parsedPayload = action.schema.safeParse(parsedRequest.data.payload);
    if (!parsedPayload.success) throw new DomainError("invalid_input", "The action payload is invalid.");

    const userId = getAuthenticatedUserId(request);
    let roles: readonly ("artist" | "client")[] = [];
    if (action.roles.length > 0) {
      if (!userId) throw new DomainError("unauthenticated", "Sign in to continue.");
      const user = await UserModel.findOne({ clerkUserId: userId, status: "active" }).select({ roles: 1 }).lean().exec();
      if (!user) throw new DomainError("not_found", "Your account could not be found.");
      const savedRoles: unknown = user.roles;
      roles = Array.isArray(savedRoles)
        ? savedRoles.filter((role): role is "artist" | "client" => role === "artist" || role === "client")
        : [];
      if (!action.roles.some((role) => roles.includes(role))) {
        throw new DomainError("forbidden", "You don't have permission to use this action.");
      }
    }

    const data = await action.handler({ userId, roles }, parsedPayload.data);
    request.log.info({ action: actionName, outcome: "success" });
    _response.status(200).json({ ok: true, data });
  } catch (error) {
    request.log.warn({ action: actionName, outcome: "error" });
    next(error);
  }
});

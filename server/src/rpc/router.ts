import { Router } from "express";
import { z } from "zod";
import { DomainError } from "../lib/errors";
import { actionRegistry } from "./registry";
import { clerkUserDeleter, getAuthenticatedUserId, requireUser } from "../middleware/auth";
import type { AuthenticatedUser } from "../middleware/auth";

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

    let user: AuthenticatedUser | null = null;
    const userId = getAuthenticatedUserId(request);
    if (action.auth || action.roles.length > 0) {
      user = await requireUser(request);
      if (action.roles.length > 0 && !action.roles.some((role) => user?.roles.includes(role))) {
        throw new DomainError("forbidden", "You don't have permission to use this action.");
      }
    }

    const data = await action.handler({
      userId: user?.clerkUserId ?? userId,
      roles: user?.roles ?? [],
      user,
      deleteClerkUser: clerkUserDeleter(request),
    }, parsedPayload.data);
    request.log.info({ action: actionName, outcome: "success" });
    _response.status(200).json({ ok: true, data });
  } catch (error) {
    request.log.warn({ action: actionName, outcome: "error" });
    next(error);
  }
});

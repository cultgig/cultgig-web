import type { RequestHandler } from "express";
import { MAINTENANCE_MESSAGE } from "../../../src/domain/freeLimits";
import { env } from "../config/env";
import { DomainError } from "../lib/errors";

export const maintenanceError = () => new DomainError("maintenance", MAINTENANCE_MESSAGE);

/**
 * Every route outside the RPC one changes something when posted to, webhooks and jobs included:
 * providers and the scheduler try again later. RPC reads stay up, so its router checks per action.
 */
export const refuseWritesInMaintenance: RequestHandler = (request, _response, next) => {
  const write = !["GET", "HEAD", "OPTIONS"].includes(request.method) && !request.path.startsWith("/api/rpc");
  next(env.MAINTENANCE_MODE && write ? maintenanceError() : undefined);
};

import { timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { env } from "../config/env";
import { DomainError } from "../lib/errors";

export const jobsRouter = Router();

jobsRouter.post("/", (request, _response, next) => {
  const expected = env.CRON_SECRET;
  const supplied = request.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const expectedBuffer = Buffer.from(expected ?? "");
  const suppliedBuffer = Buffer.from(supplied);
  if (!expected || expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
    next(new DomainError("unauthenticated", "A valid cron credential is required."));
    return;
  }
  next(new DomainError("not_configured", "No scheduled jobs are configured yet."));
});

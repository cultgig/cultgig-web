import rateLimit from "express-rate-limit";
import { DomainError } from "../lib/errors";

/** Per caller address, per minute. In memory: one server instance on the free plan. */
export function limitPerMinute(limit: number, message = "Too many requests. Try again shortly.") {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_request, _response, next) => next(new DomainError("rate_limited", message)),
  });
}

export const createGlobalRateLimit = () => rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  // Webhooks have their own, generous limit: providers stop delivering after enough failures.
  skip: (request) => request.path.startsWith("/webhooks/"),
  handler: (_request, _response, next) => next(new DomainError("rate_limited", "Too many requests. Try again shortly.")),
});

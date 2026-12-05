import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler, Request } from "express";
import { isDomainError } from "../lib/errors";
import { HTTP_STATUS_BY_DOMAIN_CODE } from "../lib/http";
import { logger } from "../lib/logger";
import { UNAVAILABLE_MESSAGE } from "../../../src/domain/freeLimits";
import { isDatabaseUnavailable, RETRY_AFTER_SECONDS } from "../lib/unavailable";

export const requestIdOf = (request: Request): string =>
  typeof request.id === "string" ? request.id : randomUUID();

/** What body-parser throws for a request it cannot read: a client mistake, not a fault of ours. */
function bodyError(error: unknown): { status: number; message: string } | null {
  const type = typeof error === "object" && error !== null && "type" in error ? String(error.type) : "";
  if (type === "entity.too.large") return { status: 413, message: "That request is too large." };
  if (type === "entity.parse.failed" || type === "encoding.unsupported" || type === "charset.unsupported") {
    return { status: 400, message: "That request could not be read." };
  }
  return null;
}

export const errorHandler: ErrorRequestHandler = (error, request, response, _next) => {
  const requestId = requestIdOf(request);

  if (isDatabaseUnavailable(error)) {
    logger.error({ requestId, errorName: (error as Error).name }, "Database unavailable");
    response.set("Retry-After", String(RETRY_AFTER_SECONDS.unavailable));
    response.status(503).json({ ok: false, code: "unavailable", message: UNAVAILABLE_MESSAGE, requestId });
    return;
  }

  if (isDomainError(error)) {
    if (error.code === "unavailable" || error.code === "maintenance") response.set("Retry-After", String(RETRY_AFTER_SECONDS[error.code]));
    const status = HTTP_STATUS_BY_DOMAIN_CODE[error.code];
    response.status(status).json({ ok: false, code: error.code, message: error.message, requestId });
    return;
  }

  const unreadable = bodyError(error);
  if (unreadable) {
    response.status(unreadable.status).json({ ok: false, code: "invalid_input", message: unreadable.message, requestId });
    return;
  }

  // The name only: a message can quote the value that caused it.
  logger.error({ requestId, errorName: error instanceof Error ? error.name : "UnknownError" }, "Unhandled request error");
  response.status(500).json({
    ok: false,
    code: "internal_error",
    message: "Something went wrong. Please try again.",
    requestId,
  });
};

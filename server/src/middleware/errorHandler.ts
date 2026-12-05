import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler, Request } from "express";
import { isDomainError } from "../lib/errors";
import { HTTP_STATUS_BY_DOMAIN_CODE } from "../lib/http";
import { logger } from "../lib/logger";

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

  if (isDomainError(error)) {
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

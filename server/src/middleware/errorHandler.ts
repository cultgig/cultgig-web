import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler } from "express";
import { isDomainError } from "../lib/errors";
import { HTTP_STATUS_BY_DOMAIN_CODE } from "../lib/http";
import { logger } from "../lib/logger";

export const errorHandler: ErrorRequestHandler = (error, request, response, _next) => {
  const requestId = typeof request.id === "string" ? request.id : randomUUID();

  if (isDomainError(error)) {
    const status = HTTP_STATUS_BY_DOMAIN_CODE[error.code];
    response.status(status).json({ ok: false, code: error.code, message: error.message, requestId });
    return;
  }

  logger.error({ requestId, errorName: error instanceof Error ? error.name : "UnknownError" }, "Unhandled request error");
  response.status(500).json({
    ok: false,
    code: "internal_error",
    message: "Something went wrong. Please try again.",
    requestId,
  });
};

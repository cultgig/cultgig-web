import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import pinoHttp from "pino-http";
import type { Logger } from "pino";

/**
 * Logs the method, the path and the status, and nothing else about the request: no headers, no
 * query string and no body, so a token or signature has nowhere to appear. The request id is the
 * one returned to the caller in error responses.
 */
export function requestLogger(logger: Logger) {
  return pinoHttp({
    logger,
    genReqId: (_request: IncomingMessage, response: ServerResponse) => {
      const id = randomUUID();
      response.setHeader("X-Request-Id", id);
      return id;
    },
    serializers: {
      req: (request: { id: unknown; method?: string; url?: string }) => ({
        id: request.id,
        method: request.method,
        path: request.url?.split("?")[0],
      }),
      res: (response: { statusCode?: number }) => ({ statusCode: response.statusCode }),
      err: (error: { type?: string }) => ({ type: error.type }),
    },
    autoLogging: {
      ignore: (request: IncomingMessage) => request.url?.startsWith("/api/rpc") ?? false,
    },
  });
}

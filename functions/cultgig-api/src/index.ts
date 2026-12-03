import { getDb } from "./db";
import {
  createRouterDependencies,
  mapActionError,
  routeRequest,
  type FunctionResult,
} from "./router";

interface FunctionRequest {
  body?: string;
  bodyJson?: unknown;
  headers?: Record<string, string | string[] | undefined>;
}

interface FunctionResponse {
  json: (body: FunctionResult, statusCode?: number) => unknown;
}

interface FunctionContext {
  req: FunctionRequest;
  res: FunctionResponse;
  log: (message: string) => void;
}

function getCallerUserId(headers: FunctionRequest["headers"]): string | null {
  const header = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === "x-appwrite-user-id")?.[1];
  return typeof header === "string" && header.trim() ? header.trim() : null;
}

function getPlatformApiKey(headers: FunctionRequest["headers"]): string | undefined {
  const header = Object.entries(headers ?? {}).find(([name]) => name.toLowerCase() === "x-appwrite-key")?.[1];
  return typeof header === "string" && header.trim() ? header.trim() : undefined;
}

function parseBody(req: FunctionRequest): unknown {
  if (req.bodyJson !== undefined) return req.bodyJson;
  if (typeof req.body !== "string") return undefined;
  return JSON.parse(req.body);
}

function responseStatus(result: FunctionResult): number {
  if (result.ok) return 200;
  switch (result.code) {
    case "invalid_input": return 400;
    case "unauthenticated": return 401;
    case "forbidden": return 403;
    case "not_found": return 404;
    case "not_configured": return 503;
    case "duplicate":
    case "conflict":
    case "invalid_transition":
    case "stale_proposal":
    case "own_proposal":
    case "already_accepted":
    case "expired":
      return 409;
  }
}

export default async function main({ req, res, log }: FunctionContext): Promise<unknown> {
  const startedAt = Date.now();
  let body: unknown;
  try {
    body = parseBody(req);
  } catch {
    const result: FunctionResult = {
      ok: false,
      code: "invalid_input",
      message: "The request body must be valid JSON.",
    };
    log(JSON.stringify({
      level: "warn",
      event: "request_rejected",
      code: result.code,
      elapsedMs: Date.now() - startedAt,
    }));
    return res.json(result, responseStatus(result));
  }

  const logEvent = (event: Record<string, unknown>) => log(JSON.stringify(event));
  let result: FunctionResult;
  try {
    const dependencies = createRouterDependencies(getDb(getPlatformApiKey(req.headers)), logEvent);
    result = await routeRequest(body, getCallerUserId(req.headers), dependencies);
  } catch (requestError) {
    result = mapActionError(requestError, "request", logEvent);
  }

  log(JSON.stringify({
    level: result.ok ? "info" : "warn",
    event: "request_completed",
    code: result.ok ? "ok" : result.code,
    elapsedMs: Date.now() - startedAt,
  }));
  return res.json(result, responseStatus(result));
}

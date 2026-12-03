import { Client, Functions } from "appwrite";
import { appConfig } from "../../config/env";
import { DomainError, type DomainErrorCode } from "../../domain/errors";

const REQUEST_TIMEOUT_MS = 15_000;
const NETWORK_ERROR_MESSAGE = "We couldn't reach Cultgig right now. Check your connection and try again.";
const DOMAIN_ERROR_CODES = new Set<DomainErrorCode>([
  "unauthenticated",
  "forbidden",
  "not_found",
  "invalid_input",
  "invalid_transition",
  "stale_proposal",
  "own_proposal",
  "already_accepted",
  "duplicate",
  "expired",
  "not_configured",
  "conflict",
]);

let functions: Functions | undefined;

function getFunctions(): Functions {
  const { endpoint, projectId } = appConfig.appwrite;
  if (!endpoint || !projectId || !appConfig.appwrite.functionId) {
    throw new DomainError("not_configured", "The Appwrite API Function isn't configured.");
  }
  if (!functions) {
    functions = new Functions(new Client().setEndpoint(endpoint).setProject(projectId));
  }
  return functions;
}

function isIdempotentRead(action: string): boolean {
  return ["get", "list", "snapshot", "public"].some((prefix) => action.startsWith(prefix));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseResponse<T>(body: string): T {
  let response: unknown;
  try {
    response = JSON.parse(body);
  } catch {
    throw new DomainError("conflict", "Cultgig returned an invalid response. Please try again.");
  }

  if (!isRecord(response)) {
    throw new DomainError("conflict", "Cultgig returned an invalid response. Please try again.");
  }

  if (response.ok === false) {
    if (
      typeof response.code === "string" &&
      DOMAIN_ERROR_CODES.has(response.code as DomainErrorCode) &&
      typeof response.message === "string"
    ) {
      throw new DomainError(response.code as DomainErrorCode, response.message);
    }
    throw new DomainError("conflict", "Cultgig returned an invalid response. Please try again.");
  }

  if (response.ok !== true || !("data" in response)) {
    throw new DomainError("conflict", "Cultgig returned an invalid response. Please try again.");
  }
  return response.data as T;
}

function executeWithTimeout(service: Functions, body: string): Promise<{ responseBody: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    service.createExecution({
      functionId: appConfig.appwrite.functionId,
      body,
      async: false,
    }),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Appwrite Function execution timed out.")), REQUEST_TIMEOUT_MS);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

export async function callApi<T>(action: string, payload?: unknown): Promise<T> {
  const service = getFunctions();
  const body = JSON.stringify({ action, payload: payload === undefined ? {} : payload });
  const attempts = isIdempotentRead(action) ? 2 : 1;

  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const execution = await executeWithTimeout(service, body);
      return parseResponse<T>(execution.responseBody);
    } catch (error) {
      if (error instanceof DomainError) throw error;
      if (attempt + 1 === attempts) {
        throw new DomainError("conflict", NETWORK_ERROR_MESSAGE);
      }
    }
  }

  throw new DomainError("conflict", NETWORK_ERROR_MESSAGE);
}

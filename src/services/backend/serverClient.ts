import { appConfig } from "../../config/env";
import { DomainError, type DomainErrorCode } from "../../domain/errors";
import { getClerkSessionToken } from "../../features/auth/sessionToken";
import { capturePostHogException } from "../../lib/posthog";
import { serviceStatus } from "../../lib/serviceStatus";
import { isIdempotentRpcAction } from "./rpcPolicy";

interface RpcResponse<T> {
  ok?: boolean;
  data?: T;
  error?: { code?: string; message?: string };
  code?: string;
  message?: string;
}

export interface RpcClientOptions {
  baseUrl: string;
  getToken?: () => Promise<string | null>;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  idleAfterMs?: number;
  coldStartTimeoutMs?: number;
  requestTimeoutMs?: number;
  retryDelayMs?: number;
}

const DOMAIN_CODES: ReadonlySet<string> = new Set<DomainErrorCode>([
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
  "rate_limited",
  "unavailable",
  "maintenance",
  "internal_error",
]);

const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const DEFAULT_IDLE_AFTER_MS = 5 * 60_000;
const DEFAULT_COLD_START_TIMEOUT_MS = 65_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;
const DEFAULT_RETRY_DELAY_MS = 300;

class RetryableNetworkError extends Error {}
class RetryableStatusError extends Error {}
class RpcTimeoutError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function domainErrorFrom(code: unknown, message: unknown): DomainError | null {
  if (typeof code !== "string" || !DOMAIN_CODES.has(code)) return null;
  return new DomainError(
    code as DomainErrorCode,
    typeof message === "string" && message.trim() ? message : "Something went wrong. Please try again.",
  );
}

function responseError<T>(status: number, body: RpcResponse<T> | null): Error {
  const code = body?.error?.code ?? body?.code;
  const message = body?.error?.message ?? body?.message;
  return domainErrorFrom(code, message) ?? new Error(
    typeof message === "string" && message.trim()
      ? message
      : `The server request failed (${status}). Please try again.`,
  );
}

/** Tells the banners, and reports server faults with the id that finds them in the logs. */
function noteFailure(action: string, response: Response, body: RpcResponse<unknown> & { requestId?: unknown } | null): void {
  const code = body?.error?.code ?? body?.code;
  if (code === "maintenance") {
    serviceStatus.setMaintenance(true);
    return;
  }
  if (response.status === 503 && code !== "not_configured") serviceStatus.reportUnavailable();
  if (response.status >= 500 && code !== "not_configured") {
    capturePostHogException(new Error(`API ${response.status} from ${action}`), {
      requestId: typeof body?.requestId === "string" ? body.requestId : response.headers?.get("x-request-id") ?? undefined,
      action,
      status: response.status,
      ...(typeof code === "string" ? { code } : {}),
    });
  }
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** Actions whose server answer carries an ETag: a repeat visit sends it back and may get a bodyless 304. */
const ETAG_ACTIONS: ReadonlySet<string> = new Set(["getPublicArtistProfile"]);
const ETAG_CACHE_MAX = 50;

export function createRpcClient(options: RpcClientOptions): <T>(action: string, input: unknown) => Promise<T> {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");
  const fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
  const getToken = options.getToken ?? getClerkSessionToken;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const idleAfterMs = options.idleAfterMs ?? DEFAULT_IDLE_AFTER_MS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  let lastCallAt: number | null = null;
  const etags = new Map<string, { etag: string; data: unknown }>();

  return async function callRpc<T>(action: string, input: unknown): Promise<T> {
    if (!baseUrl) throw new DomainError("not_configured", "The API base URL is not configured.");
    const startedAt = now();
    const coldStart = lastCallAt === null || startedAt - lastCallAt >= idleAfterMs;
    lastCallAt = startedAt;
    const timeoutMs = coldStart
      ? options.coldStartTimeoutMs ?? DEFAULT_COLD_START_TIMEOUT_MS
      : options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    const canRetry = isIdempotentRpcAction(action);
    const etagKey = ETAG_ACTIONS.has(action) ? `${action}:${JSON.stringify(input)}` : null;
    const known = etagKey ? etags.get(etagKey) : undefined;

    const attempt = async (allowRetry: boolean): Promise<T> => {
      const token = await getToken();
      const controller = new AbortController();
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          reject(new RpcTimeoutError());
        }, timeoutMs);
      });

      const requestPromise = (async () => {
        let response: Response;
        try {
          response = await fetcher(`${baseUrl}/api/rpc`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(known ? { "If-None-Match": known.etag } : {}),
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            body: JSON.stringify({ action, input }),
            signal: controller.signal,
          });
        } catch {
          throw new RetryableNetworkError();
        }

        if (allowRetry && canRetry && RETRYABLE_STATUSES.has(response.status)) {
          throw new RetryableStatusError();
        }

        if (response.status === 304 && known) {
          serviceStatus.reportReachable();
          return known.data as T;
        }

        let body: RpcResponse<T> | null = null;
        try {
          const parsed: unknown = await response.json();
          if (isRecord(parsed)) body = parsed as RpcResponse<T>;
        } catch {
          body = null;
        }

        if (response.ok && body?.ok === true && "data" in body) {
          serviceStatus.reportReachable();
          const etag = etagKey ? response.headers?.get("etag") : null;
          if (etagKey && etag) {
            if (etags.size >= ETAG_CACHE_MAX) etags.delete(etags.keys().next().value as string);
            etags.set(etagKey, { etag, data: body.data });
          }
          return body.data as T;
        }
        noteFailure(action, response, body);
        throw responseError(response.status, body);
      })();

      try {
        return await Promise.race([requestPromise, timeoutPromise]);
      } catch (error) {
        if (error instanceof RpcTimeoutError) {
          throw new DomainError("not_configured", "The server is taking longer than expected. Please try again.");
        }
        throw error;
      } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
      }
    };

    try {
      return await attempt(true);
    } catch (error) {
      const retryable = error instanceof RetryableNetworkError || error instanceof RetryableStatusError;
      if (!canRetry || !retryable) throw error;
      await sleep(retryDelayMs);
      try {
        return await attempt(false);
      } catch (retryError) {
        if (retryError instanceof RetryableNetworkError || retryError instanceof RetryableStatusError) {
          serviceStatus.reportUnavailable();
          throw new DomainError("unavailable", "We couldn't reach the server. Please try again.");
        }
        throw retryError;
      }
    } finally {
      lastCallAt = now();
    }
  };
}

/** For the few routes that aren't RPC actions. One attempt, no retry. */
export async function postApi<T>(path: string, input: unknown): Promise<T> {
  if (!appConfig.apiBaseUrl) throw new DomainError("not_configured", "The API base URL is not configured.");
  const token = await getClerkSessionToken();
  const response = await fetch(`${appConfig.apiBaseUrl.replace(/\/+$/, "")}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(DEFAULT_REQUEST_TIMEOUT_MS),
  });
  const body = await response.json().catch(() => null) as RpcResponse<T> | null;
  if (response.ok && body?.ok === true && "data" in body) return body.data as T;
  throw responseError(response.status, body);
}

const defaultRpc = createRpcClient({
  baseUrl: appConfig.apiBaseUrl,
});

export function callRpc<T>(action: string, input: unknown = {}): Promise<T> {
  return defaultRpc<T>(action, input);
}

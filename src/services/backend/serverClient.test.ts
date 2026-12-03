import { afterEach, describe, expect, it, vi } from "vitest";
import { DomainError } from "../../domain/errors";
import { createRpcClient } from "./serverClient";

const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe("RPC server client", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends a fresh Clerk token and maps API domain errors", async () => {
    const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => response({
      ok: false,
      error: { code: "invalid_input", message: "Check the form." },
    }, 400));
    const getToken = vi.fn(async () => "fresh-token");
    const callRpc = createRpcClient({
      baseUrl: "https://api.example.test/",
      fetch: fetcher as typeof fetch,
      getToken,
    });

    await expect(callRpc("saveGig", { title: "Test" })).rejects.toMatchObject({
      code: "invalid_input",
      message: "Check the form.",
    });
    const [, init] = fetcher.mock.calls[0] ?? [];
    expect(init?.headers).toMatchObject({ Authorization: "Bearer fresh-token" });
    expect(getToken).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("retries an idempotent request once after a retryable response", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(response({ ok: false, error: { code: "not_configured", message: "Sleeping" } }, 503))
      .mockResolvedValueOnce(response({ ok: true, data: { viewer: null } }));
    const callRpc = createRpcClient({
      baseUrl: "https://api.example.test",
      fetch: fetcher as typeof fetch,
      getToken: async () => null,
      sleep: async () => undefined,
    });

    await expect(callRpc("snapshot", {})).resolves.toEqual({ viewer: null });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not retry 4xx responses or non-idempotent writes", async () => {
    const fetcher = vi.fn(async () => response({
      ok: false,
      error: { code: "invalid_input", message: "Bad input." },
    }, 400));
    const callRpc = createRpcClient({
      baseUrl: "https://api.example.test",
      fetch: fetcher as typeof fetch,
      getToken: async () => null,
      sleep: async () => undefined,
    });

    await expect(callRpc("snapshot", {})).rejects.toBeInstanceOf(DomainError);
    await expect(callRpc("saveGig", {})).rejects.toMatchObject({ code: "invalid_input" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("does not retry a non-idempotent write when the server returns 503", async () => {
    const fetcher = vi.fn(async () => response({
      ok: false,
      error: { code: "not_configured", message: "This action is unavailable." },
    }, 503));
    const callRpc = createRpcClient({
      baseUrl: "https://api.example.test",
      fetch: fetcher as typeof fetch,
      getToken: async () => null,
    });

    await expect(callRpc("sendMessage", {})).rejects.toMatchObject({
      code: "not_configured",
      message: "This action is unavailable.",
    });
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("aborts a timed-out request and reports a safe timeout error", async () => {
    vi.useFakeTimers();
    let requestSignal: AbortSignal | undefined;
    const fetcher = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      requestSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        requestSignal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });
    });
    const callRpc = createRpcClient({
      baseUrl: "https://api.example.test",
      fetch: fetcher as typeof fetch,
      getToken: async () => null,
      coldStartTimeoutMs: 100,
      requestTimeoutMs: 50,
    });
    const result = expect(callRpc("snapshot", {})).rejects.toMatchObject({
      code: "not_configured",
      message: "The server is taking longer than expected. Please try again.",
    });

    await vi.advanceTimersByTimeAsync(100);
    await result;
    expect(requestSignal?.aborted).toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
  });
});

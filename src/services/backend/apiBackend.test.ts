import { describe, expect, it, vi } from "vitest";
import { createApiBackend } from "./apiBackend";

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function setup(response: Response, token: string | null = "session-token") {
  const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => response);
  const backend = createApiBackend({ baseUrl: "https://api.example.test", getToken: async () => token, fetch: fetch as typeof globalThis.fetch });
  return { backend, fetch };
}

describe("API backend", () => {
  it("sends the session token and maps server onboarding progress", async () => {
    const { backend, fetch } = setup(reply({ ok: true, data: { roles: ["artist", "client"], onboarding: { artist: { step: 2, completedAt: null }, client: { step: 0, completedAt: "2026-01-01T00:00:00Z" } } } }));

    expect(await backend.market.me()).toEqual({ roles: ["artist", "client"], onboarding: { artist: "draft", client: "complete" } });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe("https://api.example.test/api/rpc");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer session-token" });
    expect(JSON.parse(String(init?.body))).toEqual({ action: "me", input: {} });
  });

  it("surfaces the server's refusal as a domain error", async () => {
    const { backend } = setup(reply({ ok: false, error: { code: "forbidden", message: "This account is not active." } }, 403));
    await expect(backend.market.addRole("artist")).rejects.toMatchObject({ code: "forbidden", message: "This account is not active." });
  });

  it("does not treat a rejected session token as signed out", async () => {
    const fetch = vi.fn();
    const backend = createApiBackend({
      baseUrl: "https://api.example.test",
      getToken: async () => {
        throw new Error("Clerk session unavailable");
      },
      fetch: fetch as typeof globalThis.fetch,
    });
    await expect(backend.market.snapshot()).rejects.toThrow("Clerk session unavailable");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses the last snapshot version and reuses cached data when unchanged", async () => {
    const snapshot = { viewer: null, artists: [] };
    const fetch = vi.fn()
      .mockResolvedValueOnce(reply({ ok: true, data: { ...snapshot, snapshotVersion: "2026-01-01T00:00:00.000Z" } }))
      .mockResolvedValueOnce(reply({ ok: true, data: { unchanged: true, snapshotVersion: "2026-01-01T00:00:00.000Z" } }));
    const backend = createApiBackend({
      baseUrl: "https://api.example.test",
      getToken: async () => null,
      fetch: fetch as typeof globalThis.fetch,
    });

    const initial = await backend.market.snapshot();
    expect(await backend.market.snapshot()).toBe(initial);
    const [, secondRequest] = fetch.mock.calls[1];
    expect(JSON.parse(String(secondRequest?.body))).toEqual({
      action: "snapshot",
      input: { sinceVersion: "2026-01-01T00:00:00.000Z" },
    });
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";

const { createExecution } = vi.hoisted(() => ({
  createExecution: vi.fn(),
}));

vi.mock("appwrite", () => ({
  Account: class {},
  Client: class {
    setEndpoint() {
      return this;
    }

    setProject() {
      return this;
    }
  },
  Functions: class {
    createExecution = createExecution;
  },
  ID: { unique: () => "unique-id" },
  OAuthProvider: { Google: "google" },
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  createExecution.mockReset();
});

describe("Appwrite marketplace RPC", () => {
  it("maps mutations to Function actions and emits after success", async () => {
    vi.stubEnv("VITE_APPWRITE_ENDPOINT", "https://example.cloud.appwrite.io/v1");
    vi.stubEnv("VITE_APPWRITE_PROJECT_ID", "project-id");
    vi.stubEnv("VITE_APPWRITE_API_FUNCTION_ID", "cultgig-api");
    vi.resetModules();
    createExecution.mockResolvedValue({
      responseBody: JSON.stringify({ ok: true, data: null }),
    });

    const { createAppwriteBackend } = await import("./appwriteBackend");
    const backend = createAppwriteBackend();
    const listener = vi.fn();
    backend.market.subscribe(listener);

    await backend.market.updateSettings({ profileVisibility: "hidden" });

    expect(createExecution).toHaveBeenCalledWith({
      functionId: "cultgig-api",
      body: JSON.stringify({
        action: "updateSettings",
        payload: { profileVisibility: "hidden" },
      }),
      async: false,
    });
    expect(listener).toHaveBeenCalledOnce();
  });
});

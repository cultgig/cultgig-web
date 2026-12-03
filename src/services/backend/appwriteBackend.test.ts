import { afterEach, describe, expect, it, vi } from "vitest";

const { createExecution, accountMocks } = vi.hoisted(() => ({
  createExecution: vi.fn(),
  accountMocks: {
    get: vi.fn(),
    create: vi.fn(),
    createEmailPasswordSession: vi.fn(),
    createVerification: vi.fn(),
    updateVerification: vi.fn(),
    updatePrefs: vi.fn(),
    updateName: vi.fn(),
  },
}));

vi.mock("appwrite", () => ({
  Account: class {
    get = accountMocks.get;
    create = accountMocks.create;
    createEmailPasswordSession = accountMocks.createEmailPasswordSession;
    createVerification = accountMocks.createVerification;
    updateVerification = accountMocks.updateVerification;
    updatePrefs = accountMocks.updatePrefs;
    updateName = accountMocks.updateName;
  },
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
  Object.values(accountMocks).forEach((mock) => mock.mockReset());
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

  it("bootstraps signups after creating the verification request without writing account preferences", async () => {
    vi.stubEnv("VITE_APPWRITE_ENDPOINT", "https://example.cloud.appwrite.io/v1");
    vi.stubEnv("VITE_APPWRITE_PROJECT_ID", "project-id");
    vi.stubEnv("VITE_APPWRITE_API_FUNCTION_ID", "cultgig-api");
    vi.resetModules();

    accountMocks.get.mockResolvedValue({
      $id: "user-1",
      email: "artist@example.com",
      name: "Artist",
      phone: "",
      emailVerification: false,
      $createdAt: "2026-01-01T00:00:00.000Z",
      prefs: { roles: ["client"], activeRole: "client" },
    });
    createExecution.mockResolvedValue({
      responseBody: JSON.stringify({
        ok: true,
        data: {
          id: "user-1",
          email: "artist@example.com",
          displayName: "Artist",
          phone: "",
          city: "",
          avatarUrl: "",
          emailVerified: false,
          roles: ["artist"],
          activeRole: "artist",
          onboarding: { artist: "not_started", client: "not_started" },
          authProvider: "appwrite",
          isSample: false,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      }),
    });

    const { createAppwriteBackend } = await import("./appwriteBackend");
    const backend = createAppwriteBackend();
    const result = await backend.auth.signUp({
      email: "artist@example.com",
      password: "password123",
      displayName: "Artist",
      role: "artist",
    });

    expect(accountMocks.create.mock.invocationCallOrder[0]).toBeLessThan(accountMocks.createEmailPasswordSession.mock.invocationCallOrder[0]!);
    expect(accountMocks.createEmailPasswordSession.mock.invocationCallOrder[0]).toBeLessThan(accountMocks.createVerification.mock.invocationCallOrder[0]!);
    expect(accountMocks.createVerification.mock.invocationCallOrder[0]).toBeLessThan(createExecution.mock.invocationCallOrder[0]!);
    expect(createExecution).toHaveBeenCalledWith({
      functionId: "cultgig-api",
      body: JSON.stringify({ action: "bootstrapUser", payload: { roleHint: "artist" } }),
      async: false,
    });
    expect(accountMocks.updatePrefs).not.toHaveBeenCalled();
    expect(result.user.roles).toEqual(["artist"]);
    expect(result.user.activeRole).toBe("artist");
  });

  it("falls back to bootstrapUser when the authenticated user's profile is missing", async () => {
    vi.stubEnv("VITE_APPWRITE_ENDPOINT", "https://example.cloud.appwrite.io/v1");
    vi.stubEnv("VITE_APPWRITE_PROJECT_ID", "project-id");
    vi.stubEnv("VITE_APPWRITE_API_FUNCTION_ID", "cultgig-api");
    vi.resetModules();

    accountMocks.get.mockResolvedValue({
      $id: "google-user",
      email: "google@example.com",
      name: "Google User",
      phone: "",
      emailVerification: true,
      $createdAt: "2026-01-01T00:00:00.000Z",
      prefs: { roles: ["artist"], activeRole: "artist" },
    });
    createExecution
      .mockResolvedValueOnce({
        responseBody: JSON.stringify({ ok: false, code: "not_found", message: "Your account could not be found." }),
      })
      .mockResolvedValueOnce({
        responseBody: JSON.stringify({
          ok: true,
          data: {
            id: "google-user",
            email: "google@example.com",
            displayName: "Google User",
            phone: "",
            city: "",
            avatarUrl: "",
            emailVerified: true,
            roles: ["client"],
            activeRole: "client",
            onboarding: { artist: "not_started", client: "not_started" },
            authProvider: "appwrite",
            isSample: false,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        }),
      });

    const { createAppwriteBackend } = await import("./appwriteBackend");
    const user = await createAppwriteBackend().auth.getSessionUser();

    expect(createExecution).toHaveBeenNthCalledWith(1, {
      functionId: "cultgig-api",
      body: JSON.stringify({ action: "getViewer", payload: {} }),
      async: false,
    });
    expect(createExecution).toHaveBeenNthCalledWith(2, {
      functionId: "cultgig-api",
      body: JSON.stringify({ action: "bootstrapUser", payload: {} }),
      async: false,
    });
    expect(user?.roles).toEqual(["client"]);
    expect(user?.activeRole).toBe("client");
  });
});

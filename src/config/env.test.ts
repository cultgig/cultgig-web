import { afterEach, describe, expect, it, vi } from "vitest";

const publicConfig = {
  VITE_APP_MODE: "production",
  VITE_API_BASE_URL: "https://api.example.test",
  VITE_CLERK_PUBLISHABLE_KEY: "pk_test_example",
  VITE_CLOUDINARY_CLOUD_NAME: "cultgig",
  VITE_RAZORPAY_KEY_ID: "",
  VITE_PAYMENTS_ENABLED: "false",
  VITE_POSTHOG_KEY: "",
  VITE_POSTHOG_HOST: "",
};

function stubConfig(overrides: Partial<typeof publicConfig> = {}) {
  for (const [key, value] of Object.entries({ ...publicConfig, ...overrides })) {
    vi.stubEnv(key, value);
  }
}

async function loadEnvironment() {
  vi.resetModules();
  return import("./env");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("configurationReadiness", () => {
  it("lists API dependencies and marks required production config ready", async () => {
    stubConfig();
    const { appConfig, configurationReadiness, getMissingRequiredConfiguration } = await loadEnvironment();
    const items = configurationReadiness();

    expect(appConfig.apiBaseUrl).toBe("https://api.example.test");
    expect(appConfig.clerkPublishableKey).toBe("pk_test_example");
    expect(appConfig.cloudinaryCloudName).toBe("cultgig");
    expect(items.map(({ id }) => id)).toEqual([
      "app-mode",
      "api-base-url",
      "clerk",
      "cloudinary",
      "razorpay-key",
      "payments-enabled",
      "posthog-key",
      "posthog-host",
      "email",
    ]);
    expect(getMissingRequiredConfiguration()).toEqual([]);
    expect(items.find(({ id }) => id === "email")).toMatchObject({
      status: "blocked",
      required: false,
    });
  });

  it("blocks production when a required API setting or enabled payment key is missing", async () => {
    stubConfig({
      VITE_API_BASE_URL: "",
      VITE_PAYMENTS_ENABLED: "true",
    });
    const { configurationReadiness, getMissingRequiredConfiguration } = await loadEnvironment();
    const { initBackend } = await import("../services/backend");

    expect(getMissingRequiredConfiguration()).toEqual([
      "API base URL",
      "Razorpay public key",
    ]);
    expect(configurationReadiness().find(({ id }) => id === "razorpay-key")?.status).toBe("missing");
    expect(await initBackend()).toMatchObject({
      ok: false,
      reason: expect.stringContaining("Missing required production configuration"),
    });
  });

  it.each([
    ["VITE_CLERK_PUBLISHABLE_KEY", "Clerk publishable key"],
    ["VITE_API_BASE_URL", "API base URL"],
    ["VITE_CLOUDINARY_CLOUD_NAME", "Cloudinary cloud name"],
  ])("shows a configuration error, never demo data, when %s is missing", async (name, label) => {
    stubConfig({ [name]: "" });
    const { clerkEnabled, isDemoMode } = await loadEnvironment();
    const { initBackend } = await import("../services/backend");

    expect(isDemoMode).toBe(false);
    expect(clerkEnabled).toBe(false);
    expect(await initBackend()).toEqual({ ok: false, reason: `Missing required production configuration: ${label}.` });
  });

  it("rejects a secret key in the publishable key variable", async () => {
    stubConfig({ VITE_CLERK_PUBLISHABLE_KEY: "sk_test_example" });
    const { getMissingRequiredConfiguration } = await loadEnvironment();

    expect(getMissingRequiredConfiguration()).toEqual(["Clerk publishable key"]);
  });

  it("starts the API backend with Clerk when production configuration is complete", async () => {
    stubConfig();
    const { clerkEnabled } = await loadEnvironment();
    const { initBackend } = await import("../services/backend");
    const init = await initBackend();

    expect(clerkEnabled).toBe(true);
    expect(init.ok && init.backend.auth.provider).toBe("clerk");
  });

  it("requires PAYMENTS_ENABLED to be explicitly configured in production", async () => {
    stubConfig({ VITE_PAYMENTS_ENABLED: "" });
    const { configurationReadiness, getMissingRequiredConfiguration } = await loadEnvironment();

    expect(getMissingRequiredConfiguration()).toContain("PAYMENTS_ENABLED");
    expect(configurationReadiness().find(({ id }) => id === "payments-enabled")?.status).toBe("missing");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";

const publicConfig = {
  VITE_APP_MODE: "production",
  VITE_API_URL: "https://api.example.test",
  VITE_CLERK_PUBLISHABLE_KEY: "pk_test_example",
  VITE_CLOUDINARY_CLOUD_NAME: "cultgig",
  VITE_GOOGLE_OAUTH_ENABLED: "false",
  VITE_RAZORPAY_KEY_ID: "",
  VITE_PAYMENTS_ENABLED: "false",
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

    expect(appConfig.apiUrl).toBe("https://api.example.test");
    expect(appConfig.clerkPublishableKey).toBe("pk_test_example");
    expect(appConfig.cloudinaryCloudName).toBe("cultgig");
    expect(items.map(({ id }) => id)).toEqual([
      "api-url",
      "clerk",
      "cloudinary",
      "email",
      "google",
      "razorpay-key",
      "payments-enabled",
    ]);
    expect(getMissingRequiredConfiguration()).toEqual([]);
    expect(items.find(({ id }) => id === "email")).toMatchObject({
      status: "blocked",
      required: false,
    });
  });

  it("blocks production when a required API setting or enabled payment key is missing", async () => {
    stubConfig({
      VITE_API_URL: "",
      VITE_PAYMENTS_ENABLED: "true",
    });
    const { configurationReadiness, getMissingRequiredConfiguration } = await loadEnvironment();
    const { initBackend } = await import("../services/backend");

    expect(getMissingRequiredConfiguration()).toEqual([
      "Express API URL",
      "Razorpay public key",
    ]);
    expect(configurationReadiness().find(({ id }) => id === "razorpay-key")?.status).toBe("missing");
    expect(await initBackend()).toMatchObject({
      ok: false,
      reason: expect.stringContaining("Missing required production configuration"),
    });
  });

  it("requires PAYMENTS_ENABLED to be explicitly configured in production", async () => {
    stubConfig({ VITE_PAYMENTS_ENABLED: "" });
    const { configurationReadiness, getMissingRequiredConfiguration } = await loadEnvironment();

    expect(getMissingRequiredConfiguration()).toContain("PAYMENTS_ENABLED");
    expect(configurationReadiness().find(({ id }) => id === "payments-enabled")?.status).toBe("missing");
  });
});

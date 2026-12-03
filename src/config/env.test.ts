import { afterEach, describe, expect, it, vi } from "vitest";

const publicConfig = {
  VITE_APP_MODE: "production",
  VITE_APPWRITE_ENDPOINT: "https://example.cloud.appwrite.io/v1",
  VITE_APPWRITE_PROJECT_ID: "project-id",
  VITE_APPWRITE_DATABASE_ID: "cultgigdb-waitlist",
  VITE_APPWRITE_STORAGE_BUCKET_ID: "portfolio-media",
  VITE_APPWRITE_USERS_COLLECTION_ID: "users",
  VITE_APPWRITE_ARTIST_PROFILES_COLLECTION_ID: "artistProfiles",
  VITE_APPWRITE_CLIENT_PROFILES_COLLECTION_ID: "clientProfiles",
  VITE_APPWRITE_GIGS_COLLECTION_ID: "gigs",
  VITE_APPWRITE_APPLICATIONS_COLLECTION_ID: "applications",
  VITE_APPWRITE_CONVERSATIONS_COLLECTION_ID: "conversations",
  VITE_APPWRITE_MESSAGES_COLLECTION_ID: "messages",
  VITE_APPWRITE_PROPOSALS_COLLECTION_ID: "proposals",
  VITE_APPWRITE_BOOKINGS_COLLECTION_ID: "bookings",
  VITE_APPWRITE_NOTIFICATIONS_COLLECTION_ID: "notifications",
  VITE_APPWRITE_API_FUNCTION_ID: "cultgig-api",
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
  it("lists browser dependencies and marks required production config ready", async () => {
    stubConfig();
    const { appConfig, configurationReadiness, getMissingRequiredConfiguration } = await loadEnvironment();
    const items = configurationReadiness();

    expect(appConfig.appwrite.collections).toMatchObject({
      artistProfiles: "artistProfiles",
      bookings: "bookings",
      notifications: "notifications",
    });
    expect(appConfig.appwrite.functionId).toBe("cultgig-api");
    expect(appConfig.appwrite.cloudinaryCloudName).toBe("cultgig");
    expect(items.map(({ id }) => id)).toEqual([
      "appwrite-core",
      "appwrite-database",
      "appwrite-messages",
      "appwrite-proposals",
      "appwrite-bookings",
      "appwrite-notifications",
      "appwrite-conversations",
      "appwrite-function",
      "cloudinary",
      "smtp",
      "google",
      "razorpay-key",
      "payments-enabled",
    ]);
    expect(getMissingRequiredConfiguration()).toEqual([]);
    expect(items.find(({ id }) => id === "smtp")).toMatchObject({
      status: "blocked",
      required: false,
    });
  });

  it("blocks production when a required collection or enabled payment key is missing", async () => {
    stubConfig({
      VITE_APPWRITE_MESSAGES_COLLECTION_ID: "",
      VITE_PAYMENTS_ENABLED: "true",
    });
    const { configurationReadiness, getMissingRequiredConfiguration } = await loadEnvironment();
    const { initBackend } = await import("../services/backend");

    expect(getMissingRequiredConfiguration()).toEqual([
      "Appwrite messages collection ID",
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

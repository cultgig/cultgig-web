/**
 * Runtime configuration and readiness checks.
 *
 * Only public, non-secret values may be read here: anything prefixed VITE_ is bundled into the
 * browser. Server secrets (Appwrite API keys, SMTP passwords, payment keys, webhook secrets) belong
 * in Appwrite Function / server environment variables and must never be added as VITE_ variables.
 */

export type AppMode = "demo" | "production";

function readEnv(name: string): string {
  const value = (import.meta.env as Record<string, string | boolean | undefined>)[name];
  return typeof value === "string" ? value.trim() : "";
}

function resolveMode(): AppMode {
  const explicit = readEnv("VITE_APP_MODE").toLowerCase();
  if (explicit === "demo" || explicit === "production") return explicit;
  // Unset: local development defaults to demo; production builds must opt in explicitly.
  return import.meta.env.DEV ? "demo" : "production";
}

const paymentsEnabledValue = readEnv("VITE_PAYMENTS_ENABLED");

export const appConfig = {
  mode: resolveMode(),
  siteUrl: readEnv("VITE_SITE_URL") || "https://www.cultgig.com",
  appwrite: {
    endpoint: readEnv("VITE_APPWRITE_ENDPOINT"),
    projectId: readEnv("VITE_APPWRITE_PROJECT_ID"),
    databaseId: readEnv("VITE_APPWRITE_DATABASE_ID"),
    storageBucketId: readEnv("VITE_APPWRITE_STORAGE_BUCKET_ID"),
    collections: {
      users: readEnv("VITE_APPWRITE_USERS_COLLECTION_ID"),
      artistProfiles: readEnv("VITE_APPWRITE_ARTIST_PROFILES_COLLECTION_ID"),
      clientProfiles: readEnv("VITE_APPWRITE_CLIENT_PROFILES_COLLECTION_ID"),
      gigs: readEnv("VITE_APPWRITE_GIGS_COLLECTION_ID"),
      applications: readEnv("VITE_APPWRITE_APPLICATIONS_COLLECTION_ID"),
      conversations: readEnv("VITE_APPWRITE_CONVERSATIONS_COLLECTION_ID"),
      messages: readEnv("VITE_APPWRITE_MESSAGES_COLLECTION_ID"),
      proposals: readEnv("VITE_APPWRITE_PROPOSALS_COLLECTION_ID"),
      bookings: readEnv("VITE_APPWRITE_BOOKINGS_COLLECTION_ID"),
      notifications: readEnv("VITE_APPWRITE_NOTIFICATIONS_COLLECTION_ID"),
    },
    functionId: readEnv("VITE_APPWRITE_API_FUNCTION_ID"),
    cloudinaryCloudName: readEnv("VITE_CLOUDINARY_CLOUD_NAME"),
  },
  googleOAuthEnabled: readEnv("VITE_GOOGLE_OAUTH_ENABLED") === "true",
  paymentsEnabled: paymentsEnabledValue === "true",
  paymentsEnabledConfigured: paymentsEnabledValue === "true" || paymentsEnabledValue === "false",
  razorpayKeyId: readEnv("VITE_RAZORPAY_KEY_ID"),
} as const;

export const isDemoMode = appConfig.mode === "demo";

export interface ReadinessItem {
  id: string;
  label: string;
  status: "ready" | "missing" | "demo" | "blocked";
  detail: string;
  required: boolean;
}

/** Developer checklist shown at /system/readiness. Never marks provider features active without config. */
export function configurationReadiness(): ReadinessItem[] {
  const aw = appConfig.appwrite;
  const inDemo = isDemoMode;
  const endpointProjectReady = Boolean(aw.endpoint && aw.projectId);
  const requiredCollections = [
    ["messages", aw.collections.messages, "VITE_APPWRITE_MESSAGES_COLLECTION_ID"],
    ["proposals", aw.collections.proposals, "VITE_APPWRITE_PROPOSALS_COLLECTION_ID"],
    ["bookings", aw.collections.bookings, "VITE_APPWRITE_BOOKINGS_COLLECTION_ID"],
    ["notifications", aw.collections.notifications, "VITE_APPWRITE_NOTIFICATIONS_COLLECTION_ID"],
    ["conversations", aw.collections.conversations, "VITE_APPWRITE_CONVERSATIONS_COLLECTION_ID"],
  ] as const;
  const items: ReadinessItem[] = [
    {
      id: "appwrite-core",
      label: "Appwrite endpoint + project",
      status: endpointProjectReady ? "ready" : inDemo ? "demo" : "missing",
      detail: endpointProjectReady ? `Endpoint ${aw.endpoint}` : "Set VITE_APPWRITE_ENDPOINT and VITE_APPWRITE_PROJECT_ID.",
      required: true,
    },
    {
      id: "appwrite-database",
      label: "Appwrite database",
      status: aw.databaseId ? "ready" : inDemo ? "demo" : "missing",
      detail: aw.databaseId ? `Database ID ${aw.databaseId}` : "Set VITE_APPWRITE_DATABASE_ID.",
      required: true,
    },
    ...requiredCollections.map(([name, id, variable]): ReadinessItem => ({
      id: `appwrite-${name}`,
      label: `Appwrite ${name} collection ID`,
      status: id ? "ready" : inDemo ? "demo" : "missing",
      detail: id ? `Collection ID ${id}` : `Set ${variable}.`,
      required: true,
    })),
    {
      id: "appwrite-function",
      label: "Appwrite API Function",
      status: aw.functionId ? "ready" : inDemo ? "demo" : "missing",
      detail: aw.functionId ? `Function ID ${aw.functionId}` : "Set VITE_APPWRITE_API_FUNCTION_ID (expected: cultgig-api).",
      required: true,
    },
    {
      id: "cloudinary",
      label: "Cloudinary cloud name",
      status: aw.cloudinaryCloudName ? "ready" : inDemo ? "demo" : "missing",
      detail: aw.cloudinaryCloudName ? "Cloudinary configured." : "Set VITE_CLOUDINARY_CLOUD_NAME.",
      required: true,
    },
    {
      id: "smtp",
      label: "Transactional email (SMTP)",
      status: "blocked",
      detail: "Manual check: configure SMTP in Appwrite (Settings → SMTP) and verify delivery.",
      required: false,
    },
    {
      id: "google",
      label: "Google OAuth",
      status: appConfig.googleOAuthEnabled ? "ready" : "blocked",
      detail: appConfig.googleOAuthEnabled
        ? "Google OAuth is enabled; verify the provider is configured in Appwrite."
        : "Optional: enable the Appwrite Google provider and set VITE_GOOGLE_OAUTH_ENABLED=true.",
      required: false,
    },
    {
      id: "razorpay-key",
      label: "Razorpay public key",
      status: appConfig.razorpayKeyId ? "ready" : appConfig.paymentsEnabled ? "missing" : "blocked",
      detail: appConfig.razorpayKeyId
        ? "Public checkout key configured."
        : appConfig.paymentsEnabled
          ? "Payments are enabled; set VITE_RAZORPAY_KEY_ID."
          : "Optional while payments are disabled; set VITE_RAZORPAY_KEY_ID before enabling payments.",
      required: appConfig.paymentsEnabled,
    },
    {
      id: "payments-enabled",
      label: "PAYMENTS_ENABLED",
      status: appConfig.paymentsEnabledConfigured
        ? appConfig.paymentsEnabled ? "ready" : "blocked"
        : inDemo ? "demo" : "missing",
      detail: !appConfig.paymentsEnabledConfigured
        ? "Set VITE_PAYMENTS_ENABLED explicitly to true or false."
        : appConfig.paymentsEnabled
          ? "Payments are enabled; server-side payment controls must still be verified."
          : "Payments are disabled. Keep disabled until provider approval and server-side controls are ready.",
      required: !inDemo && !appConfig.paymentsEnabledConfigured,
    },
  ];
  return items;
}

export function getMissingRequiredConfiguration(): string[] {
  return configurationReadiness()
    .filter((item) => item.required && item.status !== "ready")
    .map((item) => item.label);
}

/**
 * Runtime configuration and readiness checks.
 *
 * Only public values may be read here: anything prefixed VITE_ is bundled into the browser.
 * Server secrets belong in the Express API environment and must never use a VITE_ prefix.
 */

export type AppMode = "demo" | "production";

function readEnv(name: string): string {
  const value = (import.meta.env as Record<string, string | boolean | undefined>)[name];
  return typeof value === "string" ? value.trim() : "";
}

function resolveMode(): AppMode {
  const explicit = readEnv("VITE_APP_MODE").toLowerCase();
  if (explicit === "demo" || explicit === "production") return explicit;
  return import.meta.env.DEV ? "demo" : "production";
}

const paymentsEnabledValue = readEnv("VITE_PAYMENTS_ENABLED");

export const appConfig = {
  mode: resolveMode(),
  siteUrl: readEnv("VITE_SITE_URL") || "https://www.cultgig.com",
  apiUrl: readEnv("VITE_API_URL"),
  clerkPublishableKey: readEnv("VITE_CLERK_PUBLISHABLE_KEY"),
  cloudinaryCloudName: readEnv("VITE_CLOUDINARY_CLOUD_NAME"),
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
  const inDemo = isDemoMode;
  const items: ReadinessItem[] = [
    {
      id: "api-url",
      label: "Express API URL",
      status: appConfig.apiUrl ? "ready" : inDemo ? "demo" : "missing",
      detail: appConfig.apiUrl ? "API endpoint configured." : "Set VITE_API_URL.",
      required: true,
    },
    {
      id: "clerk",
      label: "Clerk publishable key",
      status: appConfig.clerkPublishableKey ? "ready" : inDemo ? "demo" : "missing",
      detail: appConfig.clerkPublishableKey ? "Clerk configured." : "Set VITE_CLERK_PUBLISHABLE_KEY.",
      required: true,
    },
    {
      id: "cloudinary",
      label: "Cloudinary cloud name",
      status: appConfig.cloudinaryCloudName ? "ready" : inDemo ? "demo" : "missing",
      detail: appConfig.cloudinaryCloudName ? "Cloudinary configured." : "Set VITE_CLOUDINARY_CLOUD_NAME.",
      required: true,
    },
    {
      id: "email",
      label: "Transactional email (Resend)",
      status: "blocked",
      detail: "Manual check: configure Resend in the API environment and verify delivery.",
      required: false,
    },
    {
      id: "google",
      label: "Google OAuth",
      status: appConfig.googleOAuthEnabled ? "ready" : "blocked",
      detail: appConfig.googleOAuthEnabled
        ? "Google OAuth is enabled; verify the provider in Clerk."
        : "Optional: enable Google OAuth in Clerk and set VITE_GOOGLE_OAUTH_ENABLED=true.",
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

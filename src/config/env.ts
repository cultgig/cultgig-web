/**
 * Runtime configuration and readiness checks.
 *
 * Only public values may be read here: anything prefixed VITE_ is bundled into the browser.
 * Server secrets belong in the Express API environment and must never use a VITE_ prefix.
 *
 * Always read each variable by name (`import.meta.env.VITE_X`). Reading `import.meta.env` as an
 * object or with a computed key makes Vite copy every VITE_* variable into the bundle.
 */

export type AppMode = "demo" | "production";

function clean(value: string | undefined): string {
  return value?.trim() ?? "";
}

function resolveMode(): AppMode {
  const explicit = clean(import.meta.env.VITE_APP_MODE).toLowerCase();
  if (explicit === "demo" || explicit === "production") return explicit;
  return import.meta.env.DEV ? "demo" : "production";
}

const paymentsEnabledValue = clean(import.meta.env.VITE_PAYMENTS_ENABLED);

export const appConfig = {
  mode: resolveMode(),
  siteUrl: clean(import.meta.env.VITE_SITE_URL) || "https://www.cultgig.com",
  apiBaseUrl: clean(import.meta.env.VITE_API_BASE_URL).replace(/\/+$/, ""),
  clerkPublishableKey: clean(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY),
  cloudinaryCloudName: clean(import.meta.env.VITE_CLOUDINARY_CLOUD_NAME),
  razorpayKeyId: clean(import.meta.env.VITE_RAZORPAY_KEY_ID),
  paymentsEnabled: paymentsEnabledValue === "true",
  paymentsEnabledConfigured: paymentsEnabledValue === "true" || paymentsEnabledValue === "false",
  posthogKey: clean(import.meta.env.VITE_POSTHOG_KEY),
  posthogHost: clean(import.meta.env.VITE_POSTHOG_HOST),
} as const;

export const isDemoMode = appConfig.mode === "demo";

/** Whether to offer checkout. The server still decides whether an order can be created. */
export const canPayOnline = appConfig.paymentsEnabled && !isDemoMode;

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
  const required = (id: string, label: string, ready: boolean, readyDetail: string, missingDetail: string): ReadinessItem => ({
    id,
    label,
    status: ready ? "ready" : inDemo ? "demo" : "missing",
    detail: ready ? readyDetail : missingDetail,
    required: true,
  });
  const optional = (id: string, label: string, ready: boolean, readyDetail: string, missingDetail: string): ReadinessItem => ({
    id,
    label,
    status: ready ? "ready" : "blocked",
    detail: ready ? readyDetail : missingDetail,
    required: false,
  });
  // A secret key (sk_…) must never be accepted here.
  const clerkKeyValid = /^pk_(test|live)_/.test(appConfig.clerkPublishableKey);

  return [
    {
      id: "app-mode",
      label: "Backend mode",
      status: inDemo ? "demo" : "ready",
      detail: inDemo ? "Demo data in this browser (VITE_APP_MODE=demo)." : "Production: the API and Clerk are used.",
      required: false,
    },
    required("api-base-url", "API base URL", Boolean(appConfig.apiBaseUrl), "API endpoint configured.", "Set VITE_API_BASE_URL."),
    required(
      "clerk",
      "Clerk publishable key",
      clerkKeyValid,
      "Clerk configured. Verify Google and email sign-in in the Clerk dashboard.",
      appConfig.clerkPublishableKey ? "VITE_CLERK_PUBLISHABLE_KEY must start with pk_test_ or pk_live_." : "Set VITE_CLERK_PUBLISHABLE_KEY.",
    ),
    required("cloudinary", "Cloudinary cloud name", Boolean(appConfig.cloudinaryCloudName), "Cloudinary configured.", "Set VITE_CLOUDINARY_CLOUD_NAME."),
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
    optional("posthog-key", "PostHog project key", Boolean(appConfig.posthogKey), "Analytics configured.", "Optional: set VITE_POSTHOG_KEY to enable analytics."),
    optional("posthog-host", "PostHog host", Boolean(appConfig.posthogHost), "Custom PostHog host configured.", "Optional: VITE_POSTHOG_HOST defaults to https://us.i.posthog.com."),
    {
      id: "email",
      label: "Transactional email (Resend)",
      status: "blocked",
      detail: "Manual check: configure Resend in the API environment and verify delivery.",
      required: false,
    },
  ];
}

export function getMissingRequiredConfiguration(): string[] {
  return configurationReadiness()
    .filter((item) => item.required && item.status !== "ready")
    .map((item) => item.label);
}

/**
 * True when Clerk runs this session: production mode with complete configuration. Demo mode never
 * loads Clerk, and incomplete production configuration shows the configuration error screen.
 */
export const clerkEnabled = !isDemoMode && getMissingRequiredConfiguration().length === 0;

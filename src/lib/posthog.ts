import type { PostHog } from "posthog-js";

const posthogKey = import.meta.env.VITE_POSTHOG_KEY?.trim();
export const ANALYTICS_CONSENT_STORAGE_KEY = "cultgig.analytics-consent";

/** The SDK is a large download, so it is fetched after the first screen is up. */
let client: PostHog | null = null;
let loading: Promise<void> | null = null;

/** Run now, or once the SDK arrives. Does nothing when analytics was never started. */
function withClient(action: (posthog: PostHog) => void): void {
  if (client) action(client);
  else if (loading) void loading.then(() => client && action(client));
}

function whenIdle(): Promise<void> {
  return new Promise((resolve) => {
    if ("requestIdleCallback" in window) window.requestIdleCallback(() => resolve(), { timeout: 3_000 });
    else resolve();
  });
}

export type AnalyticsConsent = "accepted" | "rejected" | null;

export function isAnalyticsConsentGranted(consent: AnalyticsConsent): boolean {
  return consent === "accepted";
}

export function getAnalyticsConsent(): AnalyticsConsent {
  const value = window.localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY);
  return value === "accepted" || value === "rejected" ? value : null;
}

export function saveAnalyticsConsent(consent: Exclude<AnalyticsConsent, null>) {
  window.localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, consent);
  withClient((posthog) => applyConsent(posthog));
}

function applyConsent(posthog: PostHog) {
  if (isAnalyticsConsentGranted(getAnalyticsConsent())) posthog.opt_in_capturing();
  else posthog.opt_out_capturing();
}

export function initPostHog(): Promise<void> {
  if (!posthogKey || ["localhost", "127.0.0.1"].includes(window.location.hostname)) return Promise.resolve();
  loading ??= whenIdle()
    .then(() => Promise.all([import("posthog-js"), import("posthog-js/dist/exception-autocapture")]))
    .then(([{ default: posthog }]) => {
      if (!posthog.__loaded) {
        posthog.init(posthogKey, {
          api_host: import.meta.env.VITE_POSTHOG_HOST?.trim() || "https://us.i.posthog.com",
          defaults: "2026-08-30",
          opt_out_capturing_by_default: true,
          capture_pageview: false,
          capture_pageleave: true,
          capture_exceptions: true,
        });
        applyConsent(posthog);
      }
      client = posthog;
    })
    .catch(() => {
      // A blocked or failed download only means no analytics.
    });
  return loading;
}

export function capturePostHogPageView(pathname: string, search: string) {
  const url = `${window.location.origin}${pathname}${search}`;
  withClient((posthog) => posthog.capture("$pageview", { $current_url: url }));
}

export function identifyPostHogUser(
  userId: string,
  properties: { email?: string; displayName?: string },
) {
  withClient((posthog) => posthog.identify(userId, properties));
}

export function resetPostHogUser() {
  // Only an identified browser needs a reset; anonymous visitors keep their id across page loads.
  withClient((posthog) => {
    if (posthog.get_property("$user_state") === "identified") posthog.reset();
  });
}

export function capturePostHogException(error: unknown, additionalProperties?: Record<string, unknown>) {
  withClient((posthog) => posthog.captureException(error, additionalProperties));
}

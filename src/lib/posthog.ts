import posthog from "posthog-js";
import "posthog-js/dist/exception-autocapture";

const posthogKey = import.meta.env.VITE_POSTHOG_KEY?.trim();
export const ANALYTICS_CONSENT_STORAGE_KEY = "cultgig.analytics-consent";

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
  if (isAnalyticsConsentGranted(consent)) posthog.opt_in_capturing();
  else posthog.opt_out_capturing();
}

export function initPostHog() {
  if (
    !posthogKey ||
    posthog.__loaded ||
    ["localhost", "127.0.0.1"].includes(window.location.hostname)
  ) return;

  posthog.init(posthogKey, {
    api_host: import.meta.env.VITE_POSTHOG_HOST?.trim() || "https://us.i.posthog.com",
    defaults: "2026-08-30",
    opt_out_capturing_by_default: true,
    capture_pageview: false,
    capture_pageleave: true,
    capture_exceptions: true,
  });
  if (isAnalyticsConsentGranted(getAnalyticsConsent())) posthog.opt_in_capturing();
  else posthog.opt_out_capturing();
}

export function capturePostHogPageView(pathname: string, search: string) {
  if (!posthogKey || !posthog.__loaded) return;
  posthog.capture("$pageview", {
    $current_url: `${window.location.origin}${pathname}${search}`,
  });
}

export function identifyPostHogUser(
  userId: string,
  properties: { email?: string; displayName?: string },
) {
  if (!posthogKey || !posthog.__loaded) return;
  posthog.identify(userId, properties);
}

export function resetPostHogUser() {
  // Only an identified browser needs a reset; anonymous visitors keep their id across page loads.
  if (!posthogKey || !posthog.__loaded || posthog.get_property("$user_state") !== "identified") return;
  posthog.reset();
}

export function capturePostHogException(error: unknown, additionalProperties?: Record<string, unknown>) {
  if (!posthogKey || !posthog.__loaded) return;
  posthog.captureException(error, additionalProperties);
}

import type { CaptureResult, PostHog } from "posthog-js";
import { safeEventProperties, scrubPersonalData, type AnalyticsEventName, type AnalyticsProperties } from "../domain/analytics";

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

/** Last look at everything leaving, exceptions and page views included. */
export function scrubEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) return event;
  return {
    ...event,
    properties: scrubPersonalData(event.properties),
    ...(event.$set ? { $set: scrubPersonalData(event.$set) } : {}),
    ...(event.$set_once ? { $set_once: scrubPersonalData(event.$set_once) } : {}),
  };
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
          // Autocapture and recordings would pick up names and message text from the screen.
          autocapture: false,
          disable_session_recording: true,
          mask_personal_data_properties: true,
          before_send: scrubEvent,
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
  // The query can carry what someone searched for.
  void search;
  const url = `${window.location.origin}${pathname}`;
  withClient((posthog) => posthog.capture("$pageview", { $current_url: url }));
}

/** The account id only: no name, email or anything else about the person. */
export function identifyPostHogUser(userId: string) {
  withClient((posthog) => posthog.identify(userId));
}

export function trackEvent<Name extends AnalyticsEventName>(name: Name, properties?: AnalyticsProperties[Name]) {
  if (!isAnalyticsConsentGranted(getAnalyticsConsent())) return;
  withClient((posthog) => posthog.capture(name, safeEventProperties(name, properties)));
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

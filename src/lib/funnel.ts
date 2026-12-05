import { trackEvent } from "./posthog";
import type { Backend, MarketplaceSnapshot } from "@/services/backend/types";

/**
 * Where the artist funnel is measured. Actions are watched at the Backend interface, so screens
 * don't have to remember to report them; each event is sent only after the action succeeds.
 */
const SIGNUP_KEY = "cultgig.analytics.signing-up";
const SEEN_KEY = "cultgig.analytics.seen";
const RECENT_MS = 7 * 24 * 60 * 60 * 1_000;
const NEW_ACCOUNT_MS = 60 * 60 * 1_000;

/** Offers also happen in the client workspace, which isn't part of this funnel. */
let inClientWorkspace = false;
const offer = (name: "offer_sent" | "offer_accepted") => {
  if (!inClientWorkspace) trackEvent(name);
};

type Market = Backend["market"];
type Watchers = {
  [Method in keyof Market]?: Market[Method] extends ((...args: infer Args) => Promise<infer Result>) | undefined
    ? (args: Args, result: Result) => void
    : never;
};

const WATCHERS: Watchers = {
  addRole: ([role]) => trackEvent("role_selected", { role }),
  saveOnboardingStep: ([step]) => trackEvent("onboarding_step_completed", { step }),
  completeOnboarding: (_args, result) => {
    if (result.published) trackEvent("profile_published");
  },
  publishProfile: () => trackEvent("profile_published"),
  addPortfolioItem: ([item]) => trackEvent("portfolio_item_added", { kind: item.kind }),
  createService: () => trackEvent("service_created"),
  getGig: () => trackEvent("gig_viewed"),
  applyToGig: () => trackEvent("application_submitted"),
  sendProposal: () => offer("offer_sent"),
  respondToInquiry: ([input]) => {
    if (input.kind === "send_offer") offer("offer_sent");
  },
  respondToProposal: ([, , , response]) => {
    if (response === "accept") offer("offer_accepted");
  },
  savePayoutMethod: () => trackEvent("payout_setup_started"),
  startPayoutSetup: () => trackEvent("payout_setup_started"),
};

export function withAnalytics(backend: Backend): Backend {
  const market = new Proxy(backend.market, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      const watch = WATCHERS[property as keyof Market] as ((args: unknown[], result: unknown) => void) | undefined;
      if (!watch || typeof value !== "function") return value;
      return async (...args: unknown[]) => {
        const result: unknown = await value.apply(target, args);
        try {
          watch(args, result);
        } catch {
          // Measuring must never break the action that already succeeded.
        }
        return result;
      };
    },
  });
  return { ...backend, market };
}

export function markSignupStarted(): void {
  if (window.sessionStorage.getItem(SIGNUP_KEY)) return;
  window.sessionStorage.setItem(SIGNUP_KEY, "1");
  trackEvent("signup_started");
}

function seenIds(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Moments that happen away from this browser (a client pays, money arrives, a review lands) are
 * counted when the artist's app first sees their notification, once per browser.
 */
export function trackViewerMilestones(
  viewer: NonNullable<MarketplaceSnapshot["viewer"]>,
  notifications: MarketplaceSnapshot["notifications"],
  bookings: MarketplaceSnapshot["bookings"] = [],
  now = Date.now(),
): void {
  inClientWorkspace = viewer.activeRole === "client";
  if (window.sessionStorage.getItem(SIGNUP_KEY) && now - Date.parse(viewer.createdAt) < NEW_ACCOUNT_MS) {
    window.sessionStorage.removeItem(SIGNUP_KEY);
    trackEvent("signup_completed");
  }
  if (!viewer.roles.includes("artist")) return;
  const seen = new Set(seenIds());
  const fresh = notifications.filter((item) => item.milestone && !seen.has(item.id) && now - Date.parse(item.createdAt) < RECENT_MS);
  if (!fresh.length) return;
  for (const item of fresh) {
    // Clients are told about their confirmed bookings too.
    if (item.milestone === "booking_confirmed"
      && !bookings.some((booking) => item.path.endsWith(`/${booking.id}`) && booking.artistUserId === viewer.id)) continue;
    seen.add(item.id);
    trackEvent(item.milestone!);
  }
  window.localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-200)));
}

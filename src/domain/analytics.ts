const ONBOARDING_TOTAL_STEPS = 8;

/**
 * The artist funnel. Each event lists the only properties it may carry; anything else is dropped,
 * so a caller passing a whole form can't leak a name, email, phone number or message.
 */
export interface AnalyticsProperties {
  signup_started: undefined;
  signup_completed: undefined;
  role_selected: { role: "artist" | "client" };
  onboarding_step_completed: { step: number };
  profile_published: undefined;
  portfolio_item_added: { kind: "image" | "video" | "audio" | "link" };
  service_created: undefined;
  gig_viewed: undefined;
  application_submitted: undefined;
  offer_sent: undefined;
  offer_accepted: undefined;
  booking_confirmed: undefined;
  payout_setup_started: undefined;
  payout_received: undefined;
  review_received: undefined;
}

export type AnalyticsEventName = keyof AnalyticsProperties;

type Rule = (value: unknown) => boolean;
const oneOf = (...allowed: string[]): Rule => (value) => allowed.includes(value as string);

const ALLOWED: { [Name in AnalyticsEventName]?: Record<string, Rule> } = {
  role_selected: { role: oneOf("artist", "client") },
  onboarding_step_completed: { step: (value) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= ONBOARDING_TOTAL_STEPS },
  portfolio_item_added: { kind: oneOf("image", "video", "audio", "link") },
};

export function safeEventProperties(name: AnalyticsEventName, properties: unknown): Record<string, unknown> {
  const rules = ALLOWED[name] ?? {};
  const given = (properties ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(rules).flatMap(([key, rule]) => rule(given[key]) ? [[key, given[key]]] : []));
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** Indian mobile numbers, with or without +91 and spacing. */
const PHONE = /(?<![A-Za-z0-9])(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?![A-Za-z0-9])/g;
const URL_QUERY = /(https?:\/\/[^\s?#]+)[?#][^\s"')]*/g;

/** For text we don't write ourselves, such as error messages and addresses. */
export function scrubText(text: string): string {
  return text.replace(URL_QUERY, "$1").replace(EMAIL, "[email]").replace(PHONE, "[phone]");
}

export function scrubPersonalData<T>(value: T, depth = 0): T {
  if (typeof value === "string") return scrubText(value) as T;
  if (depth > 6 || typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map((item) => scrubPersonalData(item, depth + 1)) as T;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, scrubPersonalData(item, depth + 1)])) as T;
}

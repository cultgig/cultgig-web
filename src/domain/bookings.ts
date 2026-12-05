import type { BookingLifecycleStatus, BookingRecord, MarketplaceRole, PaymentStatus } from "../types/marketplace";
import { istDateOnly } from "./availability";
import { DomainError } from "./errors";

/**
 * Booking lifecycle state machine.
 *
 * Pre-booking stages (inquiry → proposal_received → negotiating → offer_accepted) live on the
 * conversation. A booking record is created when an exact proposal version is accepted, and starts
 * in `awaiting_payment`.
 *
 * `system` transitions can only be performed by the trusted backend (payment webhooks, scheduled
 * jobs). `admin` resolves disputes. In demo mode a clearly-labelled `demo` actor may confirm a booking WITHOUT collecting
 * money; the payment status is then `not_collected_demo`, never `paid`.
 */

export type BookingActor = MarketplaceRole | "system" | "admin" | "demo";

interface TransitionRule {
  to: BookingLifecycleStatus;
  by: BookingActor[];
  label: string;
  requiresReason?: boolean;
}

export const BOOKING_TRANSITIONS: Record<BookingLifecycleStatus, TransitionRule[]> = {
  inquiry: [],
  proposal_received: [],
  negotiating: [],
  offer_accepted: [{ to: "awaiting_payment", by: ["system"], label: "Move to payment" }],
  awaiting_payment: [
    { to: "confirmed", by: ["system", "demo"], label: "Confirm booking" },
    { to: "cancelled", by: ["client", "artist", "system"], label: "Cancel booking", requiresReason: true },
  ],
  confirmed: [
    { to: "in_progress", by: ["artist", "system"], label: "Mark event started" },
    { to: "cancelled", by: ["client", "artist"], label: "Cancel booking", requiresReason: true },
  ],
  in_progress: [
    { to: "completion_pending", by: ["artist"], label: "Mark event completed" },
    { to: "disputed", by: ["client", "artist"], label: "Raise a dispute", requiresReason: true },
  ],
  completion_pending: [
    { to: "completed", by: ["client", "system"], label: "Confirm completion" },
    { to: "disputed", by: ["client", "artist"], label: "Raise a dispute", requiresReason: true },
  ],
  // Only within the dispute window: see canOpenDispute.
  completed: [{ to: "disputed", by: ["client", "artist"], label: "Raise a dispute", requiresReason: true }],
  cancelled: [],
  disputed: [
    { to: "completed", by: ["system", "admin"], label: "Resolve as completed" },
    { to: "cancelled", by: ["system", "admin"], label: "Resolve as cancelled" },
  ],
};

export const BOOKING_STATUS_LABELS: Record<BookingLifecycleStatus, string> = {
  inquiry: "Inquiry",
  proposal_received: "Proposal received",
  negotiating: "Negotiating",
  offer_accepted: "Offer accepted",
  awaiting_payment: "Awaiting payment",
  confirmed: "Confirmed",
  in_progress: "In progress",
  completion_pending: "Completion pending",
  completed: "Completed",
  cancelled: "Cancelled",
  disputed: "Disputed",
};

/** Canonical order used for timelines and progress display. */
export const BOOKING_HAPPY_PATH: BookingLifecycleStatus[] = [
  "inquiry",
  "proposal_received",
  "negotiating",
  "offer_accepted",
  "awaiting_payment",
  "confirmed",
  "in_progress",
  "completion_pending",
  "completed",
];

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  provider_unavailable: "Online payment not available yet",
  not_collected_demo: "No payment collected (demo)",
  pending: "Payment pending",
  paid: "Paid",
  failed: "Payment failed",
  refund_pending: "Refund pending",
  refunded: "Refunded",
};

export function allowedTransitions(
  booking: Pick<BookingRecord, "status">,
  actor: BookingActor,
): TransitionRule[] {
  return BOOKING_TRANSITIONS[booking.status].filter((rule) => rule.by.includes(actor));
}

export function canTransition(
  booking: Pick<BookingRecord, "status">,
  to: BookingLifecycleStatus,
  actor: BookingActor,
): boolean {
  return allowedTransitions(booking, actor).some((rule) => rule.to === to);
}

export function assertTransition(
  booking: Pick<BookingRecord, "status">,
  to: BookingLifecycleStatus,
  actor: BookingActor,
  reason?: string,
): TransitionRule {
  const rule = BOOKING_TRANSITIONS[booking.status].find((r) => r.to === to);
  if (!rule) {
    throw new DomainError(
      "invalid_transition",
      `A booking that is ${BOOKING_STATUS_LABELS[booking.status].toLowerCase()} can't move to ${BOOKING_STATUS_LABELS[to].toLowerCase()}.`,
    );
  }
  if (!rule.by.includes(actor)) {
    throw new DomainError("forbidden", `You don't have permission to ${rule.label.toLowerCase()} for this booking.`);
  }
  if (rule.requiresReason && !reason?.trim()) {
    throw new DomainError("invalid_input", "Add a short reason so the other side and support understand what happened.");
  }
  return rule;
}

export function bookingRoleFor(booking: Pick<BookingRecord, "clientUserId" | "artistUserId">, userId: string): MarketplaceRole | null {
  if (booking.clientUserId === userId) return "client";
  if (booking.artistUserId === userId) return "artist";
  return null;
}

export function isActiveBooking(status: BookingLifecycleStatus): boolean {
  return ["awaiting_payment", "confirmed", "in_progress", "completion_pending", "disputed"].includes(status);
}

/* ------------------------------------------------------------------ */
/* List tabs                                                           */
/* ------------------------------------------------------------------ */

/** Offer-stage records are left out on purpose: those are negotiated in Messages. */
export const BOOKING_TABS = [
  { key: "upcoming", label: "Upcoming", statuses: ["confirmed"] },
  { key: "awaiting_payment", label: "Awaiting payment", statuses: ["awaiting_payment"] },
  { key: "in_progress", label: "In progress", statuses: ["in_progress", "completion_pending", "disputed"] },
  { key: "completed", label: "Completed", statuses: ["completed"] },
  { key: "cancelled", label: "Cancelled", statuses: ["cancelled"] },
] as const satisfies readonly { key: string; label: string; statuses: readonly BookingLifecycleStatus[] }[];

export type BookingTabKey = (typeof BOOKING_TABS)[number]["key"];

/* ------------------------------------------------------------------ */
/* Contacts                                                            */
/* ------------------------------------------------------------------ */

const CONTACT_STATUSES: readonly BookingLifecycleStatus[] = [
  "confirmed",
  "in_progress",
  "completion_pending",
  "completed",
  "disputed",
];

/** Contact details need both: the booking reached confirmation and the conversation was unlocked. */
export function canRevealContacts(status: BookingLifecycleStatus, contactsUnlocked: boolean): boolean {
  return contactsUnlocked && CONTACT_STATUSES.includes(status);
}

/* ------------------------------------------------------------------ */
/* Event-day timing                                                    */
/* ------------------------------------------------------------------ */

/** The event date is a calendar date in India. */
export function isEventDay(eventDate: string, now: Date): boolean {
  return istDateOnly(now) === eventDate;
}

export function hasEventStarted(eventStartsAt: Date | string, now: Date): boolean {
  return now.getTime() >= new Date(eventStartsAt).getTime();
}

export function assertCanMarkStarted(booking: { eventDate: string }, now: Date): void {
  if (!isEventDay(booking.eventDate, now)) {
    throw new DomainError("invalid_transition", "You can mark the event started only on the event date.");
  }
}

export function assertCanMarkCompleted(booking: { eventStartsAt: Date | string }, now: Date): void {
  if (!hasEventStarted(booking.eventStartsAt, now)) {
    throw new DomainError("invalid_transition", "You can mark the event completed only after it has started.");
  }
}

export const DISPUTE_WINDOW_DAYS = 7;

/** From the start of work until seven days after the event. */
export function canOpenDispute(booking: { status: BookingLifecycleStatus; eventStartsAt: Date | string }, now: Date): boolean {
  if (!["in_progress", "completion_pending", "completed"].includes(booking.status)) return false;
  return now.getTime() <= new Date(booking.eventStartsAt).getTime() + DISPUTE_WINDOW_DAYS * 24 * 60 * 60 * 1_000;
}

/* ------------------------------------------------------------------ */
/* What a participant can do now                                       */
/* ------------------------------------------------------------------ */

export interface BookingActionFlags {
  markStarted: boolean;
  markCompleted: boolean;
  confirmCompletion: boolean;
  cancel: boolean;
  reportProblem: boolean;
  /** Reporting a problem now also moves the booking to `disputed`. */
  reportOpensDispute: boolean;
  openDispute: boolean;
  /** Add your side, or evidence, to the open dispute. */
  respondDispute: boolean;
}

const OFFER_STAGES: readonly BookingLifecycleStatus[] = ["inquiry", "proposal_received", "negotiating", "offer_accepted"];

export function isOfferStage(status: BookingLifecycleStatus): boolean {
  return OFFER_STAGES.includes(status);
}

export function bookingActions(
  booking: { status: BookingLifecycleStatus; eventDate: string; eventStartsAt: Date | string | null },
  role: MarketplaceRole,
  now: Date,
  /** Off in demo mode so the whole lifecycle can be tried without waiting for the event day. */
  options: { enforceEventTiming: boolean },
): BookingActionFlags {
  const artist = role === "artist";
  const timed = options.enforceEventTiming;
  const started = booking.eventStartsAt !== null && hasEventStarted(booking.eventStartsAt, now);
  return {
    markStarted: artist && booking.status === "confirmed" && (!timed || isEventDay(booking.eventDate, now)),
    // A confirmed booking counts too: the job that starts it may not have run yet.
    markCompleted: artist
      && (booking.status === "in_progress" || booking.status === "confirmed")
      && (!timed || started),
    confirmCompletion: role === "client" && booking.status === "completion_pending",
    cancel: canTransition(booking, "cancelled", role) && !(timed && booking.status === "confirmed" && started),
    reportProblem: !isOfferStage(booking.status),
    // A finished booking is disputed only through the dispute form, which checks the window.
    reportOpensDispute: booking.status !== "completed" && canTransition(booking, "disputed", role),
    openDispute: booking.status !== "completed"
      ? canTransition(booking, "disputed", role)
      : !timed || (booking.eventStartsAt !== null && canOpenDispute({ status: booking.status, eventStartsAt: booking.eventStartsAt }, now)),
    respondDispute: booking.status === "disputed",
  };
}

/** "within an hour" or "in 36h", for countdowns. */
export function formatTimeLeft(until: Date | string, now: Date): string {
  const ms = new Date(until).getTime() - now.getTime();
  if (ms <= 0) return "any moment now";
  const hours = Math.ceil(ms / 3_600_000);
  return hours <= 1 ? "within an hour" : `in ${hours}h`;
}

export function nextBookingStep(
  booking: {
    status: BookingLifecycleStatus;
    eventDate: string;
    paymentDueAt: string | null;
    completionDueAt: string | null;
  },
  role: MarketplaceRole,
  now: Date,
): { title: string; detail: string } {
  const artist = role === "artist";
  const countdown = (until: string | null, verb: string) => (until ? ` · ${verb} ${formatTimeLeft(until, now)}` : "");
  switch (booking.status) {
    case "awaiting_payment":
      return {
        title: `Waiting for ${artist ? "the client to pay" : "your payment"}${countdown(booking.paymentDueAt, "expires")}`,
        detail: booking.paymentDueAt
          ? "The booking is cancelled automatically and the date released if payment doesn't arrive in time."
          : "The booking is confirmed once payment is received.",
      };
    case "confirmed":
      if (isEventDay(booking.eventDate, now)) {
        return {
          title: "It's event day",
          detail: artist ? "Mark the event started when you begin." : "The artist marks the event started when work begins.",
        };
      }
      return { title: "Confirmed. Get ready for the event", detail: "Share timings and venue details in your conversation." };
    case "in_progress":
      return artist
        ? { title: "Mark the event completed when you've finished", detail: "The client is then asked to confirm." }
        : { title: "The event is in progress", detail: "We'll ask you to confirm once the artist marks it completed." };
    case "completion_pending":
      return {
        title: `${artist ? "Waiting for the client to confirm" : "Confirm the event is complete"}${countdown(booking.completionDueAt, "auto-confirms")}`,
        detail: artist
          ? "If the client doesn't respond or report a problem, the booking completes automatically."
          : "Report a problem before then if something went wrong.",
      };
    case "completed":
      return {
        title: "Booking complete",
        detail: artist ? "Nothing else is needed from you." : "You can review the artist.",
      };
    case "cancelled":
      return { title: "Booking cancelled", detail: "No further action is needed." };
    case "disputed":
      return { title: "Support is reviewing a problem", detail: "Status changes are paused while the review is open." };
    default:
      return { title: "Offer under discussion", detail: "Nothing is agreed yet. Continue in your conversation." };
  }
}

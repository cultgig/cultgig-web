import { describe, expect, it } from "vitest";
import type { BookingLifecycleStatus } from "../types/marketplace";
import {
  assertTransition,
  BOOKING_TRANSITIONS,
  bookingActions,
  canRevealContacts,
  canTransition,
  formatTimeLeft,
  isEventDay,
  nextBookingStep,
  type BookingActor,
} from "./bookings";

describe("system booking transitions", () => {
  it("allows the payment timeout job to cancel an awaiting-payment booking", () => {
    expect(() => assertTransition(
      { status: "awaiting_payment" },
      "cancelled",
      "system",
      "Payment window expired",
    )).not.toThrow();
  });

  it("allows the completion job to complete a completion-pending booking", () => {
    expect(() => assertTransition(
      { status: "completion_pending" },
      "completed",
      "system",
    )).not.toThrow();
  });
});

describe("who may move each state", () => {
  const actors: BookingActor[] = ["artist", "client", "system", "admin", "demo"];
  const expected: Record<string, BookingActor[]> = {
    "offer_accepted>awaiting_payment": ["system"],
    "awaiting_payment>confirmed": ["system", "demo"],
    "awaiting_payment>cancelled": ["artist", "client", "system"],
    "confirmed>in_progress": ["artist", "system"],
    "confirmed>cancelled": ["artist", "client"],
    "in_progress>completion_pending": ["artist"],
    "in_progress>disputed": ["artist", "client"],
    "completion_pending>completed": ["client", "system"],
    "completion_pending>disputed": ["artist", "client"],
    "completed>disputed": ["artist", "client"],
    "disputed>completed": ["system", "admin"],
    "disputed>cancelled": ["system", "admin"],
  };

  it("matches the transition table exactly, with no extra routes", () => {
    const statuses = Object.keys(BOOKING_TRANSITIONS) as BookingLifecycleStatus[];
    for (const from of statuses) {
      for (const to of statuses) {
        for (const actor of actors) {
          const allowed = expected[`${from}>${to}`]?.includes(actor) ?? false;
          expect(canTransition({ status: from }, to, actor), `${actor}: ${from} > ${to}`).toBe(allowed);
        }
      }
    }
  });
});

describe("event-day rules and next actions", () => {
  const booking = { status: "confirmed" as const, eventDate: "2030-01-15", eventStartsAt: "2030-01-15T12:30:00.000Z" };
  const timed = { enforceEventTiming: true };

  it("reads the event date in Indian time", () => {
    expect(isEventDay("2030-01-15", new Date("2030-01-14T18:29:59Z"))).toBe(false);
    expect(isEventDay("2030-01-15", new Date("2030-01-14T18:30:00Z"))).toBe(true);
  });

  it("offers start on the event date and completion after the start", () => {
    const dayBefore = bookingActions(booking, "artist", new Date("2030-01-14T06:00:00Z"), timed);
    expect(dayBefore).toMatchObject({ markStarted: false, markCompleted: false, cancel: true });
    const morning = bookingActions(booking, "artist", new Date("2030-01-15T06:00:00Z"), timed);
    expect(morning).toMatchObject({ markStarted: true, markCompleted: false });
    const evening = bookingActions(booking, "artist", new Date("2030-01-15T13:00:00Z"), timed);
    expect(evening).toMatchObject({ markStarted: true, markCompleted: true });
    expect(bookingActions(booking, "client", new Date("2030-01-15T13:00:00Z"), timed))
      .toMatchObject({ markStarted: false, markCompleted: false, reportOpensDispute: false, reportProblem: true });
  });

  it("reveals contacts only when confirmed or later and unlocked", () => {
    expect(canRevealContacts("awaiting_payment", true)).toBe(false);
    expect(canRevealContacts("cancelled", true)).toBe(false);
    expect(canRevealContacts("confirmed", false)).toBe(false);
    expect(canRevealContacts("confirmed", true)).toBe(true);
  });

  it("counts down the payment window", () => {
    const now = new Date("2030-01-01T00:00:00Z");
    expect(formatTimeLeft("2030-01-02T12:00:00Z", now)).toBe("in 36h");
    expect(formatTimeLeft("2030-01-01T00:30:00Z", now)).toBe("within an hour");
    expect(formatTimeLeft("2029-12-31T00:00:00Z", now)).toBe("any moment now");
    expect(nextBookingStep(
      { status: "awaiting_payment", eventDate: "2030-01-15", paymentDueAt: "2030-01-02T12:00:00Z", completionDueAt: null },
      "artist",
      now,
    ).title).toBe("Waiting for the client to pay · expires in 36h");
  });
});

import { describe, expect, it } from "vitest";
import type { BookingLifecycleStatus } from "../types/marketplace";
import {
  allowedTransitions,
  assertCanMarkCompleted,
  assertCanMarkStarted,
  assertTransition,
  BOOKING_TRANSITIONS,
  bookingActions,
  bookingRoleFor,
  canOpenDispute,
  canRevealContacts,
  canTransition,
  formatTimeLeft,
  isActiveBooking,
  nextBookingStep,
  type BookingActor,
} from "./bookings";

const STATUSES = Object.keys(BOOKING_TRANSITIONS) as BookingLifecycleStatus[];
const movesBy = (actor: BookingActor) =>
  STATUSES.flatMap((status) => allowedTransitions({ status }, actor).map((rule) => `${status}>${rule.to}`));
const now = new Date("2026-12-05T10:00:00+05:30");

describe("who may move a booking", () => {
  it("lets the system do exactly these", () => {
    expect(movesBy("system")).toEqual([
      "offer_accepted>awaiting_payment",
      "awaiting_payment>confirmed",
      "awaiting_payment>cancelled",
      "confirmed>in_progress",
      "completion_pending>completed",
      "disputed>completed",
      "disputed>cancelled",
    ]);
  });

  it("limits staff to settling disputes and the demo to confirming", () => {
    expect(movesBy("admin")).toEqual(["disputed>completed", "disputed>cancelled"]);
    expect(movesBy("demo")).toEqual(["awaiting_payment>confirmed"]);
  });

  it("never lets a person confirm payment or leave a cancelled booking", () => {
    expect(canTransition({ status: "awaiting_payment" }, "confirmed", "client")).toBe(false);
    expect(canTransition({ status: "awaiting_payment" }, "confirmed", "artist")).toBe(false);
    expect(allowedTransitions({ status: "cancelled" }, "system")).toEqual([]);
  });

  it("explains an impossible move, a forbidden one and a missing reason", () => {
    expect(() => assertTransition({ status: "cancelled" }, "confirmed", "system")).toThrow("can't move");
    expect(() => assertTransition({ status: "awaiting_payment" }, "confirmed", "client")).toThrow("permission");
    expect(() => assertTransition({ status: "confirmed" }, "cancelled", "artist", "  ")).toThrow("reason");
    expect(assertTransition({ status: "confirmed" }, "in_progress", "system").to).toBe("in_progress");
  });
});

describe("booking helpers", () => {
  it("knows each side, active states and when contacts show", () => {
    const booking = { clientUserId: "c", artistUserId: "a" };
    expect([bookingRoleFor(booking, "c"), bookingRoleFor(booking, "a"), bookingRoleFor(booking, "x")]).toEqual(["client", "artist", null]);
    expect(isActiveBooking("disputed")).toBe(true);
    expect(isActiveBooking("completed")).toBe(false);
    expect(canRevealContacts("confirmed", true)).toBe(true);
    expect(canRevealContacts("confirmed", false)).toBe(false);
    expect(canRevealContacts("awaiting_payment", true)).toBe(false);
  });

  it("allows event actions only at the right time", () => {
    expect(() => assertCanMarkStarted({ eventDate: "2026-12-06" }, now)).toThrow("event date");
    expect(() => assertCanMarkStarted({ eventDate: "2026-12-05" }, now)).not.toThrow();
    expect(() => assertCanMarkCompleted({ eventStartsAt: "2026-12-05T18:00:00+05:30" }, now)).toThrow("after it has started");
    expect(canOpenDispute({ status: "completed", eventStartsAt: "2026-11-28T10:00:00+05:30" }, now)).toBe(true);
    expect(canOpenDispute({ status: "completed", eventStartsAt: "2026-11-27T09:00:00+05:30" }, now)).toBe(false);
    expect(canOpenDispute({ status: "confirmed", eventStartsAt: now }, now)).toBe(false);
  });

  it("offers each side only what it can do", () => {
    const confirmed = { status: "confirmed" as const, eventDate: "2026-12-05", eventStartsAt: "2026-12-05T09:00:00+05:30" };
    expect(bookingActions(confirmed, "artist", now, { enforceEventTiming: true })).toMatchObject({ markStarted: true, markCompleted: true, cancel: false });
    expect(bookingActions(confirmed, "client", now, { enforceEventTiming: true })).toMatchObject({ markStarted: false, confirmCompletion: false });
    const completed = { status: "completed" as const, eventDate: "2026-01-01", eventStartsAt: null };
    expect(bookingActions(completed, "client", now, { enforceEventTiming: true }).openDispute).toBe(false);
    expect(bookingActions(completed, "client", now, { enforceEventTiming: false }).openDispute).toBe(true);
    expect(bookingActions({ ...completed, status: "disputed" }, "artist", now, { enforceEventTiming: true }).respondDispute).toBe(true);
  });

  it("counts down in plain words", () => {
    expect(formatTimeLeft(new Date(now.valueOf() - 1), now)).toBe("any moment now");
    expect(formatTimeLeft(new Date(now.valueOf() + 1_000), now)).toBe("within an hour");
    expect(formatTimeLeft(new Date(now.valueOf() + 36 * 3_600_000), now)).toBe("in 36h");
  });

  it("has a next step for every status and both sides", () => {
    for (const status of STATUSES) {
      for (const role of ["artist", "client"] as const) {
        for (const eventDate of ["2026-12-05", "2026-12-20"]) {
          for (const due of [null, "2026-12-06T10:00:00+05:30"]) {
            const step = nextBookingStep({ status, eventDate, paymentDueAt: due, completionDueAt: due }, role, now);
            expect(step.title && step.detail, `${status}/${role}`).toBeTruthy();
          }
        }
      }
    }
  });
});

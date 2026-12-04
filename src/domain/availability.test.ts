import { describe, expect, it } from "vitest";
import {
  addCalendarDays,
  calendarDayDistance,
  isDateBookable,
  istDateOnly,
  istDateTimeToDate,
  istWeekday,
  type AvailabilityRules,
} from "./availability";

const weekdays: AvailabilityRules = {
  weekly: Array.from({ length: 5 }, (_, index) => ({ day: index + 1, available: true })),
  leadTimeDays: 0,
  maxBookingsPerDay: 1,
};
const now = new Date("2026-12-04T10:00:00.000Z");
const date = "2026-12-07";

function check(overrides: Partial<Parameters<typeof isDateBookable>[0]> = {}) {
  return isDateBookable({
    date,
    now,
    rules: weekdays,
    blockedDates: [],
    confirmedBookingsOnDate: 0,
    ...overrides,
  });
}

describe("availability date rules", () => {
  it("reports each unavailable reason in precedence order", () => {
    expect(check({ date: "2026-12-03" })).toEqual({ ok: false, reason: "past" });
    expect(check({ date: "2026-12-05", rules: { ...weekdays, leadTimeDays: 2 } })).toEqual({ ok: false, reason: "lead_time" });
    expect(check({ date: "2026-12-06" })).toEqual({ ok: false, reason: "weekday_off" });
    expect(check({ blockedDates: [{ date, reason: "manual" }] })).toEqual({ ok: false, reason: "blocked" });
    expect(check({ confirmedBookingsOnDate: 1 })).toEqual({ ok: false, reason: "fully_booked" });
  });

  it("allows a date when all availability rules pass", () => {
    expect(check()).toEqual({ ok: true });
  });

  it("uses the IST calendar day at UTC midnight boundaries", () => {
    expect(istDateOnly(new Date("2026-12-04T18:29:59.999Z"))).toBe("2026-12-04");
    expect(istDateOnly(new Date("2026-12-04T18:30:00.000Z"))).toBe("2026-12-05");
    expect(check({ now: new Date("2026-12-04T18:30:00.000Z"), date: "2026-12-04" })).toEqual({ ok: false, reason: "past" });
  });

  it("converts an IST wall-clock time to the correct instant across UTC midnight", () => {
    expect(istDateTimeToDate("2026-12-05", "00:15").toISOString()).toBe("2026-12-04T18:45:00.000Z");
    expect(istDateTimeToDate("2026-12-05", "23:45").toISOString()).toBe("2026-12-05T18:15:00.000Z");
    expect(istWeekday("2026-12-05")).toBe(6);
  });

  it("adds calendar days without relying on the host timezone", () => {
    expect(addCalendarDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(calendarDayDistance("2026-12-31", "2027-01-02")).toBe(2);
  });
});

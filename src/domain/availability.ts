export type DateOnly = `${number}-${number}-${number}`;

export interface WeeklyAvailabilityRule {
  day: number;
  available: boolean;
}

export interface AvailabilityRules {
  weekly: readonly WeeklyAvailabilityRule[];
  leadTimeDays: number;
  maxBookingsPerDay?: number;
}

export interface BlockedAvailabilityDate {
  date: string;
  reason: "manual" | "booking" | "hold";
}

export type DateBookableResult =
  | { ok: true }
  | { ok: false; reason: "past" | "lead_time" | "weekday_off" | "blocked" | "fully_booked" };

const DAY_MS = 86_400_000;
const IST_OFFSET_MINUTES = 330;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export function isDateOnly(value: string): value is DateOnly {
  if (!datePattern.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function istDateOnly(now: Date): DateOnly {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}` as DateOnly;
}

export function istWeekday(date: string): number {
  if (!isDateOnly(date)) throw new RangeError("Expected a valid YYYY-MM-DD date.");
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function addCalendarDays(date: string, days: number): DateOnly {
  if (!isDateOnly(date) || !Number.isInteger(days)) throw new RangeError("Expected a valid date and whole number of days.");
  const [year, month, day] = date.split("-").map(Number);
  const result = new Date(Date.UTC(year, month - 1, day + days));
  return `${result.getUTCFullYear()}-${String(result.getUTCMonth() + 1).padStart(2, "0")}-${String(result.getUTCDate()).padStart(2, "0")}` as DateOnly;
}

/** Interprets a wall-clock event time in IST and returns its UTC instant. */
export function istDateTimeToDate(date: string, time: string): Date {
  if (!isDateOnly(date) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new RangeError("Expected a valid IST date and HH:mm time.");
  }
  const [year, month, day] = date.split("-").map(Number);
  const [hours, minutes] = time.split(":").map(Number);
  return new Date(Date.UTC(year, month - 1, day, hours, minutes) - IST_OFFSET_MINUTES * 60_000);
}

export function isDateBookable({
  date,
  now,
  rules,
  blockedDates,
  confirmedBookingsOnDate,
}: {
  date: string;
  now: Date;
  rules: AvailabilityRules;
  blockedDates: readonly (string | BlockedAvailabilityDate)[];
  confirmedBookingsOnDate: number;
}): DateBookableResult {
  if (!isDateOnly(date) || Number.isNaN(now.getTime())) throw new RangeError("Expected valid date inputs.");
  const today = istDateOnly(now);
  if (date < today) return { ok: false, reason: "past" };

  const leadDate = addCalendarDays(today, rules.leadTimeDays);
  if (date < leadDate) return { ok: false, reason: "lead_time" };

  const weekday = istWeekday(date);
  if (!rules.weekly.some((rule) => rule.day === weekday && rule.available)) {
    return { ok: false, reason: "weekday_off" };
  }

  if (blockedDates.some((blocked) => (typeof blocked === "string" ? blocked : blocked.date) === date)) {
    return { ok: false, reason: "blocked" };
  }

  if (confirmedBookingsOnDate >= (rules.maxBookingsPerDay ?? 1)) {
    return { ok: false, reason: "fully_booked" };
  }
  return { ok: true };
}

export function calendarDayDistance(from: string, to: string): number {
  if (!isDateOnly(from) || !isDateOnly(to)) throw new RangeError("Expected valid YYYY-MM-DD dates.");
  const toUtc = (value: string) => {
    const [year, month, day] = value.split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return (toUtc(to) - toUtc(from)) / DAY_MS;
}

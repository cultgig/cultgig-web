import { useMemo } from "react";
import { cn } from "@/lib/utils";

const MONTH = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const LONG = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function utc(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

/**
 * Read-only: the next 60 days as available or unavailable, never why. Nothing here can be selected;
 * the date is chosen in the quote request.
 */
export function AvailabilityCalendar({ availability }: { availability: Record<string, boolean> }) {
  const months = useMemo(() => {
    const groups = new Map<string, { date: string; open: boolean }[]>();
    for (const date of Object.keys(availability).sort()) {
      const key = date.slice(0, 7);
      groups.set(key, [...(groups.get(key) ?? []), { date, open: availability[date] }]);
    }
    return [...groups.entries()];
  }, [availability]);
  const openCount = Object.values(availability).filter(Boolean).length;

  if (!months.length) return <p className="type-body-sm text-ink-secondary">Availability isn't shown for this artist yet.</p>;
  return (
    <div className="space-y-4">
      <p className="type-body-sm text-ink-secondary">
        {openCount === 0 ? "No open dates in the next 60 days." : `${openCount} open ${openCount === 1 ? "date" : "dates"} in the next 60 days.`}
      </p>
      {months.map(([key, days]) => {
        const offset = (utc(days[0].date).getUTCDay() + 6) % 7;
        return (
          <section key={key} aria-label={MONTH.format(utc(days[0].date))}>
            <h3 className="mb-1 type-label text-ink">{MONTH.format(utc(days[0].date))}</h3>
            <ol className="grid grid-cols-7 gap-1 text-center" aria-label={`Dates in ${MONTH.format(utc(days[0].date))}`}>
              {WEEKDAYS.map((day) => (
                <li key={day} aria-hidden className="type-caption text-ink-secondary">{day}</li>
              ))}
              {Array.from({ length: offset }, (_, i) => <li key={`pad-${i}`} aria-hidden />)}
              {days.map(({ date, open }) => (
                <li
                  key={date}
                  aria-label={`${LONG.format(utc(date))}: ${open ? "available" : "unavailable"}`}
                  data-available={open}
                  className={cn(
                    "rounded-md py-1.5 type-caption",
                    open ? "bg-brand-subtle text-brand font-semibold" : "text-ink-secondary line-through opacity-70",
                  )}
                >
                  {Number(date.slice(8))}
                </li>
              ))}
            </ol>
          </section>
        );
      })}
      <p className="flex flex-wrap gap-x-4 type-caption text-ink-secondary">
        <span><span className="font-semibold text-brand">Highlighted</span> dates are available.</span>
        <span><span className="line-through">Struck-through</span> dates are not.</span>
      </p>
    </div>
  );
}

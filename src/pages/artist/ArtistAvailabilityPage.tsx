import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeft, ArrowRight, CheckCircle, Circle, LockKey, XCircle } from "@phosphor-icons/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageHeader, SectionCard } from "@/components/shared/primitives";
import { ErrorState } from "@/components/shared/states";
import { Skeleton } from "@/components/ui/skeleton";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { toUserMessage } from "@/domain/errors";
import { addCalendarDays, calendarDayDistance, istDateOnly, istWeekday } from "@/domain/availability";
import type { ArtistAvailability, ArtistAvailabilityRules } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate } from "@/utils/format";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const LIVE_STATUSES = new Set(["awaiting_payment", "confirmed", "in_progress", "completion_pending"]);
const INITIAL_RULES: ArtistAvailabilityRules = {
  weekly: Array.from({ length: 7 }, (_, day) => ({ day, available: day >= 1 && day <= 5 })),
  leadTimeDays: 0,
  maxBookingsPerDay: 1,
};

function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

function moveMonth(date: string, amount: number): string {
  const [year, month] = date.slice(0, 7).split("-").map(Number);
  const moved = new Date(Date.UTC(year, month - 1 + amount, 1));
  return `${moved.getUTCFullYear()}-${String(moved.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function monthTitle(value: string): string {
  const [year, month] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, month - 1, 1)));
}

function datesForMonth(month: string): string[] {
  const first = monthStart(month);
  const start = addCalendarDays(first, -istWeekday(first));
  return Array.from({ length: 42 }, (_, index) => addCalendarDays(start, index));
}

function makeRange(dates: readonly string[]): string[] {
  if (!dates.length) return [];
  const start = dates.reduce((min, date) => date < min ? date : min);
  const end = dates.reduce((max, date) => date > max ? date : max);
  return Array.from({ length: calendarDayDistance(start, end) + 1 }, (_, index) => addCalendarDays(start, index));
}

export default function ArtistAvailabilityPage() {
  usePageMeta("Availability");
  const { backend } = useMarketplace();
  const today = istDateOnly(new Date());
  const [month, setMonth] = useState(monthStart(today));
  const [availability, setAvailability] = useState<ArtistAvailability | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [rules, setRules] = useState<ArtistAvailabilityRules>(INITIAL_RULES);
  const [selected, setSelected] = useState<string[]>([]);
  const [focusedDate, setFocusedDate] = useState<string>(today);
  const [savingRules, setSavingRules] = useState(false);
  const [savingDates, setSavingDates] = useState(false);
  const [rulesSaved, setRulesSaved] = useState(true);
  const rangeAnchor = useRef<string | null>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  const loadRequest = useRef(0);
  const hasLoadedRules = useRef(false);

  const calendarDates = useMemo(() => datesForMonth(month), [month]);
  const rangeFrom = calendarDates[0];
  const rangeTo = calendarDates.at(-1) ?? rangeFrom;

  const reload = useCallback(async () => {
    const requestId = ++loadRequest.current;
    setLoading(true);
    setLoadError(null);
    try {
      const result = await backend.market.getMyAvailability(rangeFrom, rangeTo);
      if (requestId !== loadRequest.current) return;
      setAvailability(result);
      if (!hasLoadedRules.current) {
        setRules(result.rules);
        setRulesSaved(true);
        hasLoadedRules.current = true;
      }
    } catch (error) {
      if (requestId === loadRequest.current) {
        setLoadError(toUserMessage(error, "We couldn't load your availability. Check your connection and try again."));
      }
    } finally {
      if (requestId === loadRequest.current) setLoading(false);
    }
  }, [backend.market, rangeFrom, rangeTo]);

  const reloadRef = useRef(reload);
  useEffect(() => {
    reloadRef.current = reload;
  }, [reload]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const target = calendarRef.current?.querySelector<HTMLButtonElement>(`[data-date="${focusedDate}"]`);
    target?.focus();
  }, [focusedDate, calendarDates]);

  const dateStates = useMemo(
    () => new Map(availability?.dates.map((item) => [item.date, item])),
    [availability],
  );
  const bookingByDate = useMemo(() => {
    const result = new Map<string, ArtistAvailability["bookings"]>();
    for (const booking of availability?.bookings ?? []) {
      if (!LIVE_STATUSES.has(booking.status)) continue;
      const entries = result.get(booking.date) ?? [];
      entries.push(booking);
      result.set(booking.date, entries);
    }
    return result;
  }, [availability]);
  const blocksByDate = useMemo(() => new Map(
    (availability?.blockedDates ?? []).map((block) => [block.date, block]),
  ), [availability]);
  const selectedBookingDate = selected.some((date) => bookingByDate.has(date)
    || ["booking", "hold"].includes(blocksByDate.get(date)?.reason ?? ""));
  const selectedBlockCount = selected.filter((date) => blocksByDate.has(date)).length;
  const selectedOpenCount = selected.length - selectedBlockCount;
  const rulesDirty = !rulesSaved;
  const sortedBookings = [...(availability?.bookings ?? [])]
    .filter((booking) => LIVE_STATUSES.has(booking.status) && booking.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date));

  const toggleDate = (date: string, shiftKey = false) => {
    if (shiftKey && rangeAnchor.current) {
      setSelected((current) => [...new Set([...current, ...makeRange([rangeAnchor.current!, date])])].sort());
    } else {
      setSelected((current) => current.includes(date) ? current.filter((value) => value !== date) : [...current, date].sort());
      rangeAnchor.current = date;
    }
    setFocusedDate(date);
  };

  const onCalendarKeyDown = (event: KeyboardEvent<HTMLButtonElement>, date: string) => {
    const moves: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    if (event.key in moves) {
      event.preventDefault();
      const next = addCalendarDays(date, moves[event.key]);
      if (event.shiftKey && !rangeAnchor.current) rangeAnchor.current = date;
      if (event.shiftKey) {
        setSelected((current) => [...new Set([...current, ...makeRange([rangeAnchor.current!, next])])].sort());
      }
      setFocusedDate(next);
      const nextMonth = monthStart(next);
      if (nextMonth !== month) setMonth(nextMonth);
      return;
    }
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      toggleDate(date, event.shiftKey);
    }
  };

  const updateWeekly = (day: number, availableValue: boolean) => {
    setRules((current) => ({
      ...current,
      weekly: current.weekly.map((rule) => rule.day === day ? { ...rule, available: availableValue } : rule),
    }));
    setRulesSaved(false);
  };

  const saveRules = async () => {
    setSavingRules(true);
    try {
      await backend.market.saveAvailabilityRules(rules);
      setRulesSaved(true);
      toast.success("Weekly availability saved");
      await reload();
    } catch (error) {
      toast.error(toUserMessage(error, "We couldn't save your availability rules. Please try again."));
    } finally {
      setSavingRules(false);
    }
  };

  const blockSelected = async () => {
    const dates = selected.filter((date) => !blocksByDate.has(date));
    if (!dates.length) return;
    setSavingDates(true);
    try {
      await backend.market.blockDates(dates, "Artist unavailable");
      setSelected([]);
      toast.success(`${dates.length} date${dates.length === 1 ? "" : "s"} blocked`, {
        action: {
          label: "Undo",
          onClick: () => {
            void backend.market.unblockDates(dates).then(() => reloadRef.current()).catch((error: unknown) => {
              toast.error(toUserMessage(error, "We couldn't undo that block. Please try again."));
            });
          },
        },
      });
      await reload();
    } catch (error) {
      toast.error(toUserMessage(error, "We couldn't block those dates. Please try again."));
    } finally {
      setSavingDates(false);
    }
  };

  const unblockSelected = async () => {
    const dates = selected.filter((date) => blocksByDate.get(date)?.reason === "manual");
    if (!dates.length) return;
    setSavingDates(true);
    try {
      await backend.market.unblockDates(dates);
      setSelected([]);
      toast.success(`${dates.length} date${dates.length === 1 ? "" : "s"} unblocked`, {
        action: {
          label: "Undo",
          onClick: () => {
            void backend.market.blockDates(dates, "Artist unavailable").then(() => reloadRef.current()).catch((error: unknown) => {
              toast.error(toUserMessage(error, "We couldn't undo that unblock. Please try again."));
            });
          },
        },
      });
      await reload();
    } catch (error) {
      toast.error(toUserMessage(error, "We couldn't unblock those dates. Please try again."));
    } finally {
      setSavingDates(false);
    }
  };

  const changeMonth = (amount: number) => {
    const next = moveMonth(month, amount);
    setMonth(next);
    setFocusedDate(monthStart(next));
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Availability"
        description="Set your weekly rhythm, lead time, and dates you need off. Booking holds cannot be removed here."
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.35fr)_minmax(18rem,0.8fr)]">
        <SectionCard className="max-sm:-mx-2 max-sm:p-2" title="Calendar" description="Select dates to block or unblock. Use Shift-click for a range, or arrow keys to move around.">
          <div className="flex items-center justify-between gap-2">
            <Button type="button" size="icon" variant="outline" aria-label="Previous month" onClick={() => changeMonth(-1)}>
              <ArrowLeft size={18} aria-hidden />
            </Button>
            <h2 className="type-h3 text-ink" aria-live="polite">{monthTitle(month)}</h2>
            <Button type="button" size="icon" variant="outline" aria-label="Next month" onClick={() => changeMonth(1)}>
              <ArrowRight size={18} aria-hidden />
            </Button>
          </div>

          {loadError ? (
            <div className="mt-4"><ErrorState title="We couldn't load your dates" description={`${loadError} Check your connection, then try again.`} onRetry={() => void reload()} /></div>
          ) : loading && !availability ? (
            <div className="mt-4 grid grid-cols-7 gap-0.5 sm:gap-1" aria-busy="true" aria-label="Loading dates">
              {calendarDates.map((date) => <Skeleton key={date} className="h-11 rounded-lg" />)}
            </div>
          ) : (
            <div ref={calendarRef} className="mt-4 space-y-0.5 text-center sm:space-y-1" role="grid" aria-label={`${monthTitle(month)} availability`}>
              <div className="grid grid-cols-7 gap-0.5 sm:gap-1" role="row">
                {WEEKDAYS.map((day) => (
                  <div key={day} role="columnheader" aria-label={day} className="py-2 type-label-sm text-ink-secondary">
                    {day.slice(0, 2)}
                  </div>
                ))}
              </div>
              {Array.from({ length: 6 }, (_, week) => calendarDates.slice(week * 7, week * 7 + 7)).map((dates) => (
                <div key={dates[0]} className="grid grid-cols-7 gap-0.5 sm:gap-1" role="row">
                  {dates.map((date) => {
                const inMonth = date.slice(0, 7) === month.slice(0, 7);
                const state = dateStates.get(date);
                const bookings = bookingByDate.get(date) ?? [];
                const isSelected = selected.includes(date);
                const block = blocksByDate.get(date);
                const status = bookings.length ? "Booking" : block?.reason === "manual"
                  ? "Blocked" : block ? "Booking hold" : state?.available ? "Available"
                    : state?.reason ? state.reason.replaceAll("_", " ") : "Unavailable";
                const Marker = bookings.length || (block?.reason !== undefined && block.reason !== "manual")
                  ? LockKey
                  : block?.reason === "manual" || state?.available === false ? XCircle
                    : state?.available ? CheckCircle : Circle;
                return (
                  <div key={date} role="gridcell" aria-selected={isSelected} className="min-w-0">
                    <button
                      type="button"
                      data-date={date}
                      tabIndex={date === focusedDate ? 0 : -1}
                      aria-label={`${formatDate(date)}, ${status}${bookings.length ? `, ${bookings.length} booking${bookings.length === 1 ? "" : "s"}` : ""}`}
                      aria-pressed={isSelected}
                      onClick={(event) => toggleDate(date, event.shiftKey)}
                      onKeyDown={(event) => onCalendarKeyDown(event, date)}
                      className={[
                        "flex min-h-11 w-full min-w-0 flex-col items-center justify-center rounded-lg border px-0.5 py-1 text-xs transition-colors",
                        inMonth ? "text-ink" : "text-ink-secondary",
                        isSelected ? "border-brand bg-brand/10 ring-1 ring-brand" : "border-transparent hover:bg-surface-low",
                        date === today ? "font-bold" : "",
                        state?.available === true && !block && !bookings.length ? "bg-status-success/5" : "",
                        (state?.available === false || block || bookings.length) && !isSelected ? "bg-surface-low" : "",
                      ].join(" ")}
                      title={`${formatDate(date)} — ${status}`}
                    >
                      <span>{Number(date.slice(-2))}</span>
                      <span className="mt-0.5 flex items-center gap-0.5 text-micro leading-none">
                        <Marker size={11} weight="bold" aria-hidden />
                        <span className="sr-only">{status}</span>
                      </span>
                    </button>
                    {bookings.map((booking) => (
                      <Link
                        key={booking.id}
                        to={`/bookings/${booking.id}`}
                        className="mt-0.5 block truncate rounded bg-surface-container px-1 py-0.5 text-micro text-ink underline underline-offset-2"
                        aria-label={`Open booking: ${booking.title}`}
                        title={booking.title}
                      >
                        {booking.title}
                      </Link>
                    ))}
                  </div>
                );
                  })}
                </div>
              ))}
            </div>
          )}

          <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 border-t border-line pt-4 text-xs text-ink-secondary" aria-label="Calendar legend">
            <span className="inline-flex items-center gap-1"><CheckCircle size={15} className="text-status-success" aria-hidden /> Available</span>
            <span className="inline-flex items-center gap-1"><XCircle size={15} aria-hidden /> Unavailable or blocked</span>
            <span className="inline-flex items-center gap-1"><LockKey size={15} aria-hidden /> Booking or hold</span>
            <span className="inline-flex items-center gap-1"><Circle size={15} aria-hidden /> Select a date</span>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <span className="mr-auto text-sm text-ink-secondary" aria-live="polite">
              {selected.length ? `${selected.length} selected` : "No dates selected"}
            </span>
            <Button type="button" variant="outline" disabled={!selected.length || !selectedOpenCount || savingDates || loading} onClick={() => void blockSelected()}>
              Block selected
            </Button>
            <Button type="button" variant="outline" disabled={!selected.length || !selectedBlockCount || selectedBookingDate || savingDates || loading} onClick={() => void unblockSelected()}>
              Unblock selected
            </Button>
          </div>
          {selectedBookingDate && <p className="mt-2 text-xs text-status-warning" role="status">Booking and hold dates are read-only and cannot be manually unblocked.</p>}
          {loading && availability && <p className="mt-2 type-caption text-ink-secondary" role="status">Loading dates…</p>}
        </SectionCard>

        <div className="space-y-6">
          <SectionCard title="Weekly availability" description="Choose the weekdays you normally accept bookings.">
            <div className="grid gap-2">
              {WEEKDAYS.map((day, index) => {
                const enabled = rules.weekly.find((rule) => rule.day === index)?.available ?? false;
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={enabled}
                    onClick={() => updateWeekly(index, !enabled)}
                    className="flex min-h-11 items-center justify-between rounded-lg border border-line px-3 py-2 text-left text-sm hover:bg-surface-low"
                  >
                    <span>{day}</span>
                    <span className="inline-flex items-center gap-1 text-xs text-ink-secondary">
                      {enabled ? <CheckCircle size={17} aria-hidden /> : <XCircle size={17} aria-hidden />}
                      {enabled ? "On" : "Off"}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="space-y-1 text-sm font-medium text-ink">
                Lead time (days)
                <Input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={365}
                  step={1}
                  value={rules.leadTimeDays}
                  onChange={(event) => {
                    setRules((current) => ({ ...current, leadTimeDays: Number(event.target.value) }));
                    setRulesSaved(false);
                  }}
                  aria-label="Lead time in days"
                />
                <span className="block text-xs font-normal text-ink-secondary">How far ahead a client must book.</span>
              </label>
              <label className="space-y-1 text-sm font-medium text-ink">
                Max bookings per day
                <Input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={20}
                  step={1}
                  value={rules.maxBookingsPerDay}
                  onChange={(event) => {
                    setRules((current) => ({ ...current, maxBookingsPerDay: Number(event.target.value) }));
                    setRulesSaved(false);
                  }}
                  aria-label="Maximum bookings per day"
                />
                <span className="block text-xs font-normal text-ink-secondary">Dates fill when this limit is reached.</span>
              </label>
            </div>
            <Button className="mt-4 w-full" disabled={!rulesDirty || savingRules || loading || rules.leadTimeDays < 0 || rules.leadTimeDays > 365 || rules.maxBookingsPerDay < 1 || rules.maxBookingsPerDay > 20} onClick={() => void saveRules()}>
              {savingRules ? "Saving…" : "Save weekly rules"}
            </Button>
          </SectionCard>

          <SectionCard title="Upcoming bookings">
            {sortedBookings.length ? (
              <ul className="space-y-2">
                {sortedBookings.slice(0, 12).map((booking) => (
                  <li key={booking.id} className="flex min-w-0 items-center gap-2">
                    <LockKey size={16} className="shrink-0 text-ink-secondary" aria-hidden />
                    <span className="shrink-0 text-xs text-ink-secondary">{formatDate(booking.date)}</span>
                    <Link to={`/bookings/${booking.id}`} className="min-w-0 truncate text-sm text-brand underline underline-offset-2">
                      {booking.title}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="type-body-sm text-ink-secondary">No upcoming bookings in this month.</p>
            )}
          </SectionCard>
        </div>
      </div>
    </div>
  );
}

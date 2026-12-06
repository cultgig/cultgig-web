import { useCallback, useEffect, useRef, useState } from "react";
import { CalendarBlank, CalendarCheck, ListBullets } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { BookingStatusBadge, DemoBadge } from "@/components/shared/StatusBadge";
import { PageHeader } from "@/components/shared/primitives";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/shared/states";
import { BOOKING_TABS, formatTimeLeft, type BookingTabKey } from "@/domain/bookings";
import { formatPaise } from "@/domain/money";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import type { BookingListItem, BookingPage } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { BookingLifecycleStatus, BookingRecord, MarketplaceRole } from "@/types/marketplace";
import { daysUntil, formatDate, parseDateOnly, toDateOnly } from "@/utils/format";

export function BookingCard({
  id,
  title,
  otherPartyName,
  city,
  eventDate,
  status,
  amountPaise,
  isSample,
  note,
}: {
  id: string;
  title: string;
  otherPartyName: string;
  city: string;
  eventDate: string;
  status: BookingLifecycleStatus;
  amountPaise: number;
  isSample: boolean;
  note?: string;
}) {
  const days = daysUntil(eventDate);
  const countdown = days >= 0 && status !== "completed" && status !== "cancelled"
    ? `, ${days === 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`}`
    : "";
  return (
    <Link to={`/bookings/${id}`} className="flex flex-col gap-3 rounded-xl border border-line bg-surface p-4 transition-colors hover:bg-surface-low sm:flex-row sm:items-center">
      <div className="flex w-16 shrink-0 flex-col items-center rounded-lg bg-surface-low py-2">
        <span className="type-label-sm text-ink-secondary">{parseDateOnly(eventDate).toLocaleString("en-IN", { month: "short" })}</span>
        <span className="figure font-display text-xl font-semibold text-ink-strong">{eventDate.slice(8)}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate type-h4 text-ink">{title}</p>
          {isSample && <DemoBadge />}
        </div>
        <p className="type-body-sm text-ink-secondary">with {otherPartyName}, {city}{countdown}</p>
        {note && <p className="type-caption text-ink-secondary">{note}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
        <BookingStatusBadge status={status} />
        <span className="type-label tabular-nums text-ink">{formatPaise(amountPaise)}</span>
      </div>
    </Link>
  );
}

/** Row for the dashboards, which read bookings from the snapshot. */
export function BookingRow({ booking, role }: { booking: BookingRecord; role: MarketplaceRole }) {
  return (
    <BookingCard
      id={booking.id}
      title={booking.title}
      otherPartyName={role === "client" ? booking.artistName : booking.clientName}
      city={booking.city}
      eventDate={booking.eventDate}
      status={booking.status}
      amountPaise={booking.grossAmountPaise}
      isSample={booking.isSample}
    />
  );
}

function deadlineNote(item: BookingListItem): string | undefined {
  const now = new Date();
  if (item.paymentDueAt) return `Payment window closes ${formatTimeLeft(item.paymentDueAt, now)}`;
  if (item.completionDueAt) return `Auto-confirms ${formatTimeLeft(item.completionDueAt, now)}`;
  return undefined;
}

function clientBookingAction(item: BookingListItem): { label: string; to: string } {
  if (item.status === "awaiting_payment") return { label: "Pay now", to: `/checkout/${item.id}` };
  if (item.status === "completion_pending") return { label: "Confirm completion", to: `/bookings/${item.id}` };
  if (item.status === "completed") return { label: "Review artist", to: `/bookings/${item.id}#booking-review` };
  if (item.status === "confirmed" || item.status === "in_progress") return { label: "Message artist", to: `/bookings/${item.id}` };
  if (item.status === "disputed") return { label: "Add your side", to: `/bookings/${item.id}` };
  return { label: "View booking", to: `/bookings/${item.id}` };
}

function BookingListEntry({ item, role }: { item: BookingListItem; role: MarketplaceRole }) {
  const action = role === "client" ? clientBookingAction(item) : null;
  return (
    <li className="space-y-2">
      <BookingCard {...item} note={deadlineNote(item)} />
      {action && (
        <Link
          to={action.to}
          className="inline-flex min-h-11 items-center rounded-lg border border-line px-3 type-label text-brand hover:bg-surface-low"
        >
          {action.label}
        </Link>
      )}
    </li>
  );
}

function BookingItems({ items, role }: { items: BookingListItem[]; role: MarketplaceRole }) {
  return (
    <ul className="space-y-3">
      {items.map((item) => <BookingListEntry key={item.id} item={item} role={role} />)}
    </ul>
  );
}

const EMPTY_COPY: Record<BookingTabKey, { title: string; description: string }> = {
  upcoming: { title: "No upcoming events", description: "Confirmed bookings appear here until the event starts." },
  awaiting_payment: { title: "Nothing waiting for payment", description: "A booking waits here after an offer is accepted." },
  in_progress: { title: "Nothing in progress", description: "Events appear here from the start until completion is confirmed." },
  completed: { title: "No completed bookings yet", description: "Finished work is kept here." },
  cancelled: { title: "No cancelled bookings", description: "Cancelled bookings are kept here for your records." },
};

function BookingTabs({ role }: { role: MarketplaceRole }) {
  const { backend, bookings: snapshotBookings } = useMarketplace();
  const [tab, setTab] = useState<BookingTabKey>("upcoming");
  const [page, setPage] = useState<{ tab: BookingTabKey; data: BookingPage } | null>(null);
  const [counts, setCounts] = useState<BookingPage["counts"] | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadId, setReloadId] = useState(0);
  const activeTab = useRef(tab);

  const fetchPage = useCallback((key: BookingTabKey, cursor?: string) => {
    const statuses = [...BOOKING_TABS.find((entry) => entry.key === key)!.statuses];
    return backend.market.listMyBookings({ role, status: statuses, ...(cursor ? { cursor } : {}) });
  }, [backend, role]);

  useEffect(() => {
    let active = true;
    activeTab.current = tab;
    setFailed(false);
    fetchPage(tab)
      .then((data) => {
        if (!active) return;
        setPage({ tab, data });
        setCounts(data.counts);
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [fetchPage, tab, reloadId, snapshotBookings]);

  const current = page?.tab === tab ? page.data : null;

  const loadMore = async () => {
    if (!current?.nextCursor) return;
    setLoadingMore(true);
    try {
      const next = await fetchPage(tab, current.nextCursor);
      if (activeTab.current === tab) setPage({ tab, data: { ...next, items: [...current.items, ...next.items] } });
    } catch {
      setFailed(true);
    } finally {
      setLoadingMore(false);
    }
  };

  const tabCount = (statuses: readonly BookingLifecycleStatus[]) => statuses.reduce((total, status) => total + (counts?.[status] ?? 0), 0);

  return (
    <Tabs value={tab} onValueChange={(value) => setTab(value as BookingTabKey)}>
      <TabsList className="w-full justify-start overflow-x-auto">
        {BOOKING_TABS.map((entry) => (
          <TabsTrigger key={entry.key} value={entry.key}>
            {entry.label}{counts ? ` (${tabCount(entry.statuses)})` : ""}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value={tab} className="mt-4 space-y-3">
        {failed ? (
          <ErrorState title="We couldn't load your bookings" description="Check your connection and try again." onRetry={() => setReloadId((value) => value + 1)} />
        ) : !current ? (
          <ListSkeleton />
        ) : current.items.length ? (
          <>
            <BookingItems items={current.items} role={role} />
            {current.nextCursor && (
              <div className="flex justify-center">
                <Button variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Load more bookings"}</Button>
              </div>
            )}
          </>
        ) : (
          <EmptyState
            icon={CalendarCheck}
            {...EMPTY_COPY[tab]}
            action={role === "client" ? { label: "Find artists", to: "/explore" } : { label: "Discover gigs", to: "/artist/gigs" }}
          />
        )}
      </TabsContent>
    </Tabs>
  );
}

const CALENDAR_STATUSES: BookingLifecycleStatus[] = ["awaiting_payment", "confirmed", "in_progress", "completion_pending", "completed", "disputed"];
/** A safety stop; one person's month fits well inside it. */
const MAX_MONTH_PAGES = 5;

function BookingCalendar({ role }: { role: MarketplaceRole }) {
  const { backend, bookings: snapshotBookings } = useMarketplace();
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selected, setSelected] = useState<Date | undefined>(undefined);
  const monthKey = toDateOnly(month).slice(0, 7);
  const [loaded, setLoaded] = useState<{ month: string; items: BookingListItem[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloadId, setReloadId] = useState(0);

  useEffect(() => {
    let active = true;
    setFailed(false);
    const load = async () => {
      const items: BookingListItem[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_MONTH_PAGES; page += 1) {
        const result = await backend.market.listMyBookings({ role, month: monthKey, status: CALENDAR_STATUSES, ...(cursor ? { cursor } : {}) });
        items.push(...result.items);
        if (!result.nextCursor) break;
        cursor = result.nextCursor;
      }
      if (active) setLoaded({ month: monthKey, items });
    };
    load().catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [backend, role, monthKey, reloadId, snapshotBookings]);

  const items = loaded?.month === monthKey ? loaded.items : null;
  const selectedDate = selected ? toDateOnly(selected) : null;
  const shown = items?.filter((item) => !selectedDate || item.eventDate === selectedDate) ?? [];

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[auto_1fr]">
      <div className="justify-self-start rounded-xl border border-line bg-surface p-2">
        <Calendar
          mode="single"
          month={month}
          onMonthChange={(next) => { setMonth(next); setSelected(undefined); }}
          selected={selected}
          onSelect={setSelected}
          modifiers={{ booked: (items ?? []).map((item) => parseDateOnly(item.eventDate)) }}
          modifiersClassNames={{ booked: "[&>button]:font-semibold [&>button]:underline [&>button]:underline-offset-4 [&>button]:ring-1 [&>button]:ring-inset [&>button]:ring-brand" }}
        />
      </div>
      <section aria-live="polite" className="min-w-0 space-y-3">
        <h2 className="type-h3 text-ink-strong">
          {selectedDate ? formatDate(selectedDate) : month.toLocaleString("en-IN", { month: "long", year: "numeric" })}
        </h2>
        {failed ? (
          <ErrorState title="We couldn't load this month" description="Check your connection and try again." onRetry={() => setReloadId((value) => value + 1)} />
        ) : !items ? (
          <ListSkeleton count={2} />
        ) : shown.length ? (
          <BookingItems items={shown} role={role} />
        ) : (
          <EmptyState compact icon={CalendarBlank} title={selectedDate ? "Nothing booked on this day" : "Nothing booked this month"} />
        )}
        {selected && (
          <Button variant="link" className="px-0" onClick={() => setSelected(undefined)}>Show the whole month</Button>
        )}
      </section>
    </div>
  );
}

export function BookingsListPage({ role }: { role: MarketplaceRole }) {
  usePageMeta(role === "client" ? "Your bookings" : "Bookings");
  const [view, setView] = useState<"list" | "calendar">("list");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bookings"
        description={role === "client" ? "Every artist you've agreed terms with, from payment to review." : "Your agreed work and where each booking stands."}
        actions={
          <ToggleGroup type="single" variant="outline" value={view} onValueChange={(value) => { if (value) setView(value as "list" | "calendar"); }} aria-label="View">
            <ToggleGroupItem value="list"><ListBullets aria-hidden /> List</ToggleGroupItem>
            <ToggleGroupItem value="calendar"><CalendarBlank aria-hidden /> Calendar</ToggleGroupItem>
          </ToggleGroup>
        }
      />
      {view === "list" ? <BookingTabs key={role} role={role} /> : <BookingCalendar key={role} role={role} />}
    </div>
  );
}

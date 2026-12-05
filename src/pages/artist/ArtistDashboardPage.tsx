import { useCallback, useEffect, useState } from "react";
import { CheckCircle, Circle } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { PageHeader, SectionCard, StatTile } from "@/components/shared/primitives";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { toUserMessage } from "@/domain/errors";
import { formatPaise } from "@/domain/money";
import { ReviewSummaryCard } from "@/features/reviews/ReviewSummaryCard";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { BookingCard } from "@/pages/shared/BookingsPages";
import type { ArtistDashboard } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate } from "@/utils/format";

const POLL_MS = 60_000;

/**
 * Loads the dashboard, and every minute asks whether the snapshot version has moved. The snapshot
 * only changes identity when it has, which reloads the dashboard.
 */
function useDashboard() {
  const { backend, refresh, bookings } = useMarketplace();
  const [data, setData] = useState<ArtistDashboard | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    setError("");
    backend.market.getArtistDashboard().then(setData, (cause) => setError(toUserMessage(cause, "We couldn't load your dashboard. Check your connection and try again.")));
  }, [backend]);

  useEffect(load, [load, bookings]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  return { data, error, load };
}

function greeting(now: Date): string {
  const hour = now.getHours();
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

function budget(gig: ArtistDashboard["gigs"][number]): string {
  if (!gig.budgetMaxPaise) return "Open to quotes";
  return gig.budgetMinPaise === gig.budgetMaxPaise
    ? formatPaise(gig.budgetMaxPaise)
    : `${formatPaise(gig.budgetMinPaise)} to ${formatPaise(gig.budgetMaxPaise)}`;
}

function Dashboard({ data }: { data: ArtistDashboard }) {
  return (
    <>
      {data.checklist && (
        <SectionCard title="Your first week">
          <ul className="space-y-2">
            {data.checklist.map((item) => (
              <li key={item.path} className="flex items-center gap-2 type-body-sm">
                {item.done
                  ? <CheckCircle weight="fill" className="shrink-0 text-status-success" aria-label="Done" />
                  : <Circle className="shrink-0 text-ink-muted" aria-label="To do" />}
                <Link to={item.path} className={item.done ? "text-ink-secondary line-through" : "text-ink hover:text-brand hover:underline"}>{item.label}</Link>
              </li>
            ))}
          </ul>
        </SectionCard>
      )}

      <section aria-labelledby="do-next" className="space-y-3">
        <h2 id="do-next" className="type-h3 text-ink-strong">Do this next</h2>
        {data.nextActions.length ? (
          <ul className="space-y-2">
            {data.nextActions.map((action) => (
              <li key={action.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4">
                <div className="min-w-0 flex-1">
                  <p className="type-h4 text-ink">{action.title}</p>
                  <p className="type-body-sm text-ink-secondary">{action.detail}</p>
                </div>
                <Button asChild size="sm"><Link to={action.path}>{action.actionLabel}</Link></Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="type-body-sm text-ink-secondary">Nothing is waiting on you right now.</p>
        )}
      </section>

      {data.newArtist ? (
        <EmptyState
          title="Your first booking starts here"
          description="Apply to a few gigs that match your craft. A clear quote and relevant work make the biggest difference."
          action={{ label: "Find gigs", to: "/artist/gigs" }}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            <StatTile label="Open applications" value={data.counts.openApplications} to="/artist/applications" />
            <StatTile label="Pending inquiries" value={data.counts.pendingInquiries} to="/messages" />
            <StatTile label="Active bookings" value={data.counts.activeBookings} to="/artist/bookings" />
            <StatTile label="Held until completion" value={formatPaise(data.earnings.heldPaise)} to="/artist/earnings" />
            <StatTile label="Releasable" value={formatPaise(data.earnings.releasablePaise)} to="/artist/earnings" />
            <StatTile label="Paid this month" value={formatPaise(data.earnings.paidThisMonthPaise)} to="/artist/earnings" />
          </div>

          <SectionCard title="Upcoming" actions={<Link to="/artist/bookings" className="type-label text-brand touch:inline-flex touch:min-h-11 touch:min-w-11 touch:items-center">All bookings</Link>}>
            {data.upcoming.length ? (
              <div className="grid gap-2 lg:grid-cols-3">
                {data.upcoming.map((booking) => (
                  <BookingCard
                    key={booking.bookingId}
                    id={booking.bookingId}
                    title={booking.title}
                    otherPartyName={booking.otherPartyName}
                    city={booking.city}
                    eventDate={booking.eventDate}
                    status={booking.status}
                    amountPaise={booking.amountPaise}
                    isSample={false}
                  />
                ))}
              </div>
            ) : (
              <p className="type-body-sm text-ink-secondary">No confirmed bookings coming up.</p>
            )}
          </SectionCard>
        </>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard title="Gigs for you" actions={<Link to="/artist/gigs" className="type-label text-brand touch:inline-flex touch:min-h-11 touch:min-w-11 touch:items-center">See all</Link>}>
          {data.gigs.length ? (
            <ul className="divide-y divide-line">
              {data.gigs.map((gig) => (
                <li key={gig.id} className="py-2.5">
                  <Link to={`/artist/gigs/${gig.id}`} className="type-label text-ink hover:text-brand">{gig.title}</Link>
                  <p className="type-body-sm text-ink-secondary">{gig.city} · {formatDate(gig.eventDate)} · {budget(gig)}</p>
                  {gig.matchReasons.length > 0 && <p className="type-caption text-ink-secondary">{gig.matchReasons.slice(0, 2).join(", ")}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="type-body-sm text-ink-secondary">No new matching gigs. Add secondary categories to see more.</p>
          )}
        </SectionCard>
        <ReviewSummaryCard reviews={data.reviews} />
      </div>
    </>
  );
}

export default function ArtistDashboardPage() {
  usePageMeta("Artist dashboard");
  const { viewer } = useMarketplace();
  const { data, error, load } = useDashboard();
  if (!viewer) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${greeting(new Date())}, ${viewer.displayName.split(" ")[0]}`}
        description={data?.responseLabel ?? "Here's what needs your attention."}
        actions={data?.profileSlug && (
          <Button asChild variant="outline">
            <Link to={`/artists/${data.profileSlug}`}>View public profile</Link>
          </Button>
        )}
      />
      {data ? (
        <>
          {error && <p role="alert" className="type-body-sm text-status-error">{error} <button type="button" className="underline" onClick={load}>Try again</button></p>}
          <Dashboard data={data} />
        </>
      ) : error ? <ErrorState description={error} onRetry={load} /> : <PageSkeleton rows={3} />}
    </div>
  );
}

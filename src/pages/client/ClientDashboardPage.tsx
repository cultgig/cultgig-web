import { ArrowRight, Briefcase, CalendarCheck, CheckCircle, Clock, MagnifyingGlass, Sparkle, Users } from "@phosphor-icons/react";
import { ArtistCard } from "@/components/marketplace/ArtistCard";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { PageHeader, SectionCard, StatTile } from "@/components/shared/primitives";
import { formatPaise } from "@/domain/money";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate } from "@/utils/format";
import { useClientDashboard } from "@/services/queries";

export default function ClientDashboardPage() {
  usePageMeta("Client dashboard");
  const { viewer } = useMarketplace();
  const dashboard = useClientDashboard();

  if (!viewer) return null;
  if (dashboard.isPending) return <PageSkeleton rows={2} />;
  if (dashboard.isError || !dashboard.data) {
    return (
      <ErrorState
        page
        title="We couldn't load your dashboard"
        description="Your gigs and bookings are safe. Check your connection and try again."
        onRetry={() => void dashboard.refetch()}
      />
    );
  }

  const data = dashboard.data;
  const firstName = viewer.displayName.trim().split(/\s+/)[0] || "there";
  const brandNew = data.newClient
    && data.counts.openGigs === 0
    && data.counts.newApplicants === 0
    && data.counts.activeBookings === 0
    && data.upcoming.length === 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${firstName}`}
        description="Your gigs, artists and bookings at a glance."
        actions={
          <>
            <Button asChild variant="outline"><Link to="/explore"><MagnifyingGlass aria-hidden /> Find artists</Link></Button>
            <Button asChild><Link to="/client/gigs/new"><Briefcase aria-hidden /> Post a gig</Link></Button>
          </>
        }
      />

      {brandNew && (
        <EmptyState
          icon={Sparkle}
          title="Let's find the right artist for your event"
          description="Start by browsing artists or posting a gig. You can compare applicants, agree on an offer, and manage the booking here."
          action={{ label: "Browse artists", to: "/explore" }}
          secondaryAction={{ label: "Post your first gig", to: "/client/gigs/new" }}
        />
      )}

      <SectionCard
        title="Do this next"
        description="The most time-sensitive things are at the top."
      >
        {data.nextActions.length ? (
          <ol className="divide-y divide-line">
            {data.nextActions.map((action) => (
              <li key={action.id} className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="type-label text-ink-strong">{action.title}</p>
                  <p className="mt-1 type-body-sm text-ink-secondary">{action.detail}</p>
                  {action.dueAt && action.kind !== "event" && (
                    <p className="mt-1 inline-flex items-center gap-1 type-caption text-ink-secondary">
                      <Clock size={14} aria-hidden /> Due {formatDate(action.dueAt)}
                    </p>
                  )}
                </div>
                <Button asChild size="sm"><Link to={action.path}>{action.actionLabel}<ArrowRight aria-hidden /></Link></Button>
              </li>
            ))}
          </ol>
        ) : (
          <EmptyState
            compact
            title="You're all caught up"
            description="When an artist applies, sends an offer or needs a response, it will show up here."
            action={{ label: "Find artists", to: "/explore" }}
          />
        )}
      </SectionCard>

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatTile label="Open gigs" value={data.counts.openGigs} to="/client/gigs" />
        <StatTile label="New applicants" value={data.counts.newApplicants} to="/client/gigs" />
        <StatTile label="Live negotiations" value={data.counts.liveNegotiations} to="/messages" />
        <StatTile label="Active bookings" value={data.counts.activeBookings} to="/client/bookings" />
      </div>

      <SectionCard
        title="Upcoming events"
        description="Your next confirmed bookings."
        actions={<Link to="/client/bookings" className="type-label text-brand touch:inline-flex touch:min-h-11 touch:items-center">All bookings</Link>}
      >
        {data.upcoming.length ? (
          <div className="grid gap-3 md:grid-cols-3">
            {data.upcoming.map((booking) => (
              <Link
                key={booking.bookingId}
                to={`/bookings/${booking.bookingId}`}
                className="rounded-lg border border-line bg-surface-low p-4 transition-colors hover:border-line-strong"
              >
                <span className="flex items-start justify-between gap-3">
                  <CalendarCheck size={20} className="shrink-0 text-brand" aria-hidden />
                  <span className="type-label text-ink-strong">{formatDate(booking.eventDate)}</span>
                </span>
                <span className="mt-3 block truncate type-h4 text-ink-strong">{booking.title}</span>
                <span className="mt-1 block type-body-sm text-ink-secondary">{booking.artistName} · {booking.city}</span>
                <span className="mt-3 flex items-center justify-between border-t border-line pt-3 type-label-sm text-ink">
                  <span>{formatPaise(booking.amountPaise)}</span>
                  <ArrowRight size={16} aria-hidden />
                </span>
              </Link>
            ))}
          </div>
        ) : (
          <EmptyState
            compact
            icon={CalendarCheck}
            title="No upcoming bookings"
            description="Once you accept an artist's offer and confirm the booking, your event will appear here."
            action={{ label: "Find artists", to: "/explore" }}
          />
        )}
      </SectionCard>

      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <SectionCard title="Recommended artists" description="A few artists picked from your city and hiring preferences.">
          {data.recommended.length ? (
            <div className="grid gap-4 sm:grid-cols-2">
              {data.recommended.map((artist) => <ArtistCard key={artist.id} artist={artist} />)}
            </div>
          ) : (
            <EmptyState
              compact
              icon={Users}
              title="More artists are joining"
              description="Try browsing the full directory to find artists who match your event."
              action={{ label: "Explore artists", to: "/explore" }}
            />
          )}
        </SectionCard>

        <SectionCard title="Recent activity" description="The latest updates on your gigs and bookings.">
          {data.recentActivity.length ? (
            <ol className="space-y-4">
              {data.recentActivity.map((item) => (
                <li key={item.id} className="flex gap-3">
                  <span className="mt-1 size-2 shrink-0 rounded-full bg-brand" aria-hidden />
                  <Link to={item.path} className="min-w-0 flex-1 rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-line-focus">
                    <span className="block type-label-sm text-ink-strong">{item.title}</span>
                    <span className="mt-0.5 block type-caption text-ink-secondary">{item.detail}</span>
                    <time className="mt-1 block type-caption text-ink-secondary" dateTime={item.createdAt}>{formatDate(item.createdAt)}</time>
                  </Link>
                </li>
              ))}
            </ol>
          ) : (
            <EmptyState
              compact
              icon={Clock}
              title="Your updates will appear here"
              description="We'll keep the latest applications, offers, payments and reviews together."
            />
          )}
        </SectionCard>
      </div>

      <SectionCard title="Your spending" description="Paid booking totals, after recorded refunds.">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <p className="type-caption text-ink-secondary">This month</p>
            <p className="mt-1 figure type-h3 text-ink-strong">{formatPaise(data.spend.thisMonthPaise)}</p>
          </div>
          <div>
            <p className="type-caption text-ink-secondary">Lifetime</p>
            <p className="mt-1 figure type-h3 text-ink-strong">{formatPaise(data.spend.lifetimePaise)}</p>
          </div>
          <div>
            <p className="type-caption text-ink-secondary">Held for upcoming events</p>
            <p className="mt-1 figure type-h3 text-ink-strong">{formatPaise(data.spend.heldUpcomingPaise)}</p>
          </div>
        </div>
      </SectionCard>

      {data.checklist && (
        <SectionCard title="Your first steps" description="A simple path from idea to confirmed booking.">
          <ol className="grid gap-3 sm:grid-cols-2">
            {data.checklist.map((item, index) => (
              <li key={item.id}>
                <Link
                  to={item.path}
                  className="flex h-full items-center gap-3 rounded-lg border border-line bg-surface-low p-4 hover:border-line-strong"
                >
                  {item.done
                    ? <CheckCircle size={20} weight="fill" className="shrink-0 text-status-success" aria-hidden />
                    : <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-line-strong type-caption text-ink-secondary">{index + 1}</span>}
                  <span className={item.done ? "type-body-sm text-ink-secondary line-through" : "type-label-sm text-ink"}>{item.label}</span>
                  {!item.done && <ArrowRight size={16} className="ml-auto shrink-0 text-ink-secondary" aria-hidden />}
                </Link>
              </li>
            ))}
          </ol>
        </SectionCard>
      )}
    </div>
  );
}

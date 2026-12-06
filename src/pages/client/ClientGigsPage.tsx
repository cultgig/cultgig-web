import { useCallback, useEffect, useState } from "react";
import { Briefcase, CalendarBlank, Clock, Eye, PencilSimple, Plus, UsersThree } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { GigStatusBadge } from "@/components/shared/StatusBadge";
import { PageHeader } from "@/components/shared/primitives";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/shared/states";
import { categoryLabel } from "@/data/categories";
import { canTransitionGig, GIG_STATUS_LABELS } from "@/domain/gigs";
import { formatPaise } from "@/domain/money";
import { toUserMessage } from "@/domain/errors";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { ClientGigListItem, ClientGigPage } from "@/services/backend/types";
import type { GigStatus } from "@/types/marketplace";
import { formatDate } from "@/utils/format";

const tabs: GigStatus[] = ["open", "draft", "paused", "filled", "closed"];
const emptyCounts = { draft: 0, open: 0, paused: 0, filled: 0, closed: 0 };

function daysLeft(date: string): string {
  const timestamp = new Date(date).valueOf();
  if (!Number.isFinite(timestamp)) return "";
  const days = Math.ceil((timestamp - Date.now()) / 86_400_000);
  if (days < 0) return "Applications closed";
  if (days === 0) return "Closes today";
  return `${days} day${days === 1 ? "" : "s"} left`;
}

function GigManagementCard({
  item,
  onStatus,
}: {
  item: ClientGigListItem;
  onStatus: (gigId: string, status: "paused" | "closed") => Promise<void>;
}) {
  const { gig } = item;
  return (
    <article className="space-y-4 rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <GigStatusBadge status={gig.status} />
            <span className="type-caption text-ink-secondary">{categoryLabel(gig.category)}</span>
          </div>
          <h2 className="type-h3 text-ink-strong">
            <Link to={`/client/gigs/${gig.id}`} className="hover:text-brand">{gig.title || "Untitled draft"}</Link>
          </h2>
        </div>
        {gig.status === "open" && (
          <span className="inline-flex items-center gap-1 type-caption text-ink-secondary">
            <Clock size={14} aria-hidden /> {daysLeft(gig.applicationDeadline)}
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2 type-body-sm text-ink-secondary">
        {gig.eventDate && <span className="inline-flex items-center gap-1"><CalendarBlank size={15} aria-hidden /> {formatDate(gig.eventDate)}</span>}
        {gig.city && <span>{gig.venueType === "online" ? "Online" : gig.city}</span>}
        {gig.budgetMinInr != null && gig.budgetMaxInr != null && (
          <span>{formatPaise(Math.round(gig.budgetMinInr * 100))}–{formatPaise(Math.round(gig.budgetMaxInr * 100))}</span>
        )}
        <span className="inline-flex items-center gap-1">
          <UsersThree size={15} aria-hidden /> {item.applicationCount} applicant{item.applicationCount === 1 ? "" : "s"}
          {item.newApplicationCount > 0 && <strong className="text-brand">· {item.newApplicationCount} new</strong>}
          {item.shortlistedCount > 0 && <span>· {item.shortlistedCount} shortlisted</span>}
        </span>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-line pt-4">
        <Button size="sm" asChild>
          <Link to={`/client/gigs/${gig.id}`}><Eye aria-hidden /> View applicants</Link>
        </Button>
        {canTransitionGig(gig.status, "paused") && (
          <ConfirmDialog
            trigger={<Button size="sm" variant="outline">Pause</Button>}
            title="Pause this gig?"
            description="It will be hidden from search and stop accepting new applications. Existing applications remain available."
            confirmLabel="Pause gig"
            onConfirm={() => onStatus(gig.id, "paused")}
          />
        )}
        {canTransitionGig(gig.status, "closed") && (
          <ConfirmDialog
            trigger={<Button size="sm" variant="outline">Close</Button>}
            title="Close this gig?"
            description="It will stop accepting applications and cannot be reopened."
            confirmLabel="Close gig"
            destructive
            onConfirm={() => onStatus(gig.id, "closed")}
          />
        )}
        <Button size="sm" variant="ghost" asChild>
          <Link to={`/client/gigs/${gig.id}/edit`}><PencilSimple aria-hidden /> Edit</Link>
        </Button>
      </div>
    </article>
  );
}

export default function ClientGigsPage() {
  usePageMeta("My gigs");
  const { backend, run } = useMarketplace();
  const [tab, setTab] = useState<GigStatus>("open");
  const [page, setPage] = useState<ClientGigPage>({ items: [], counts: emptyCounts, nextCursor: null });
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (status: GigStatus, cursor?: string, append = false) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const result = await backend.market.listMyGigs({ status, ...(cursor ? { cursor } : {}) });
      setPage((current) => ({
        ...result,
        items: append ? [...current.items, ...result.items] : result.items,
      }));
    } catch (caught) {
      setError(toUserMessage(caught, "We couldn't load your gigs."));
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [backend]);

  useEffect(() => {
    void load(tab);
  }, [load, tab]);

  const changeStatus = async (gigId: string, status: "paused" | "closed") => {
    await run((b) => b.market.setGigStatus(gigId, status), {
      success: `Gig ${status === "paused" ? "paused" : "closed"}`,
    });
    await load(tab);
  };

  const total = Object.values(page.counts).reduce((sum, value) => sum + value, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="My gigs"
        description="Manage your briefs and review artists who apply."
        actions={<Button asChild><Link to="/client/gigs/new"><Plus aria-hidden /> Post a gig</Link></Button>}
      />
      <Tabs value={tab} onValueChange={(value) => setTab(value as GigStatus)}>
        <TabsList className="w-full justify-start overflow-x-auto">
          {tabs.map((status) => (
            <TabsTrigger key={status} value={status}>
              {GIG_STATUS_LABELS[status]} ({page.counts[status]})
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={tab} className="mt-6 space-y-6">
      {loading ? <ListSkeleton count={4} /> : error ? (
        <ErrorState description={error} onRetry={() => void load(tab)} />
      ) : page.items.length ? (
        <>
          <div className="grid gap-4 xl:grid-cols-2">
            {page.items.map((item) => <GigManagementCard key={item.gig.id} item={item} onStatus={changeStatus} />)}
          </div>
          {page.nextCursor && (
            <div className="flex justify-center">
              <Button variant="outline" disabled={loadingMore} onClick={() => void load(tab, page.nextCursor!, true)}>
                {loadingMore ? "Loading…" : "Load more gigs"}
              </Button>
            </div>
          )}
        </>
      ) : total ? (
        <EmptyState compact icon={Briefcase} title={`No ${GIG_STATUS_LABELS[tab].toLowerCase()} gigs`} description="Choose another tab to see gigs in a different status." />
      ) : (
        <EmptyState
          icon={Briefcase}
          title="You haven't posted a gig yet"
          description="Add the event details, location and budget. Artists can then apply with their quotes."
          action={{ label: "Post your first gig", to: "/client/gigs/new" }}
          secondaryAction={{ label: "Browse artists", to: "/explore" }}
        />
      )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

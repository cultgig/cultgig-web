import { useEffect, useRef, useState } from "react";
import { ChatCircleText, FileText } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { ApplicationStatusBadge } from "@/components/shared/StatusBadge";
import { PageHeader } from "@/components/shared/primitives";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/shared/states";
import { APPLICATION_STATUS_LABELS } from "@/domain/gigs";
import { formatPaise } from "@/domain/money";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import type { ApplicationPage, MyApplication } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { ApplicationStatus } from "@/types/marketplace";
import { formatDate, formatRelative } from "@/utils/format";

const TABS: ApplicationStatus[] = ["submitted", "shortlisted", "in_negotiation", "accepted", "declined", "withdrawn"];

const EMPTY_COPY: Record<ApplicationStatus, { title: string; description: string }> = {
  submitted: { title: "Nothing waiting for a reply", description: "Applications you send appear here until the client responds." },
  shortlisted: { title: "No shortlists yet", description: "When a client shortlists you, the application moves here." },
  in_negotiation: { title: "Nothing in negotiation", description: "Applications you're discussing terms on appear here." },
  accepted: { title: "No accepted applications yet", description: "Once an offer is accepted, you'll find it here." },
  declined: { title: "No declined applications", description: "Applications a client turns down appear here." },
  withdrawn: { title: "Nothing withdrawn", description: "Applications you pull back appear here." },
};

export default function ArtistApplicationsPage() {
  usePageMeta("My applications");
  const { backend, run } = useMarketplace();
  const [tab, setTab] = useState<ApplicationStatus>("submitted");
  const [page, setPage] = useState<ApplicationPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadId, setReloadId] = useState(0);
  const activeTab = useRef(tab);

  useEffect(() => {
    let active = true;
    activeTab.current = tab;
    setPage(null);
    setFailed(false);
    backend.market.listMyApplications({ status: tab })
      .then((result) => { if (active) setPage(result); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [backend, tab, reloadId]);

  // Counts survive a tab change so the labels don't flicker while the next list loads.
  const [counts, setCounts] = useState<ApplicationPage["counts"] | null>(null);
  useEffect(() => { if (page) setCounts(page.counts); }, [page]);

  const loadMore = async () => {
    if (!page?.nextCursor) return;
    setLoadingMore(true);
    const requested = tab;
    const next = await run((b) => b.market.listMyApplications({ status: requested, cursor: page.nextCursor! }));
    if (next && activeTab.current === requested) setPage({ ...next, items: [...page.items, ...next.items] });
    setLoadingMore(false);
  };

  const withdraw = async (application: MyApplication) => {
    await run((b) => b.market.withdrawApplication(application.id).then(() => true), { success: "Application withdrawn" });
    setReloadId((value) => value + 1);
  };

  return (
    <div className="space-y-6">
      <PageHeader title="My applications" description="Track every gig you've applied to." actions={<Button asChild><Link to="/artist/gigs">Find more gigs</Link></Button>} />
      <Tabs value={tab} onValueChange={(value) => setTab(value as ApplicationStatus)}>
        <TabsList className="w-full justify-start overflow-x-auto">
          {TABS.map((status) => (
            <TabsTrigger key={status} value={status}>
              {APPLICATION_STATUS_LABELS[status]}{counts ? ` (${counts[status]})` : ""}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value={tab} className="mt-4 space-y-3">
          {failed ? (
            <ErrorState title="We couldn't load your applications" description="Check your connection and try again." onRetry={() => setReloadId((value) => value + 1)} />
          ) : !page ? (
            <ListSkeleton />
          ) : page.items.length ? (
            <>
              <ul className="space-y-3">
                {page.items.map((application) => (
                  <li key={application.id} className="rounded-xl border border-line bg-surface p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        {application.gig
                          ? <Link to={`/artist/gigs/${application.gigId}`} className="type-h4 text-ink hover:text-brand">{application.gig.title}</Link>
                          : <p className="type-h4 text-ink">Gig no longer available</p>}
                        <p className="type-caption text-ink-secondary">
                          {application.gig ? `${application.gig.clientDisplayName}, ${formatDate(application.gig.eventDate)}, ${application.gig.city}` : "The client removed this gig."}
                        </p>
                      </div>
                      <ApplicationStatusBadge status={application.status} />
                    </div>
                    <p className="mt-2 line-clamp-2 type-body-sm text-ink-secondary">{application.coverNote}</p>
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                      <div className="mr-auto">
                        <p className="type-label tabular-nums text-ink">Quote {formatPaise(application.quotePaise)}</p>
                        <p className="type-caption text-ink-secondary">Last activity: {formatRelative(application.lastActivityAt)}</p>
                      </div>
                      {application.conversationId && (
                        <Button asChild size="sm">
                          <Link to={`/messages/${application.conversationId}`}><ChatCircleText aria-hidden /> Open chat</Link>
                        </Button>
                      )}
                      {application.canWithdraw && (
                        <ConfirmDialog
                          trigger={<Button size="sm" variant="outline">Withdraw</Button>}
                          title="Withdraw this application?"
                          description="Your pending offer is closed and the client is told. You can't apply to this gig again."
                          confirmLabel="Withdraw application"
                          destructive
                          onConfirm={() => void withdraw(application)}
                        />
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {page.nextCursor && (
                <div className="flex justify-center">
                  <Button variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Load more"}</Button>
                </div>
              )}
            </>
          ) : (
            <EmptyState icon={FileText} {...EMPTY_COPY[tab]} action={{ label: "Discover gigs", to: "/artist/gigs" }} />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

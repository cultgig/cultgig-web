import { useState } from "react";
import { ArrowRight, UsersThree } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ExpiryChip } from "@/components/marketplace/ExpiryChip";
import { PageHeader } from "@/components/shared/primitives";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { toUserMessage } from "@/domain/errors";
import { buildClientInbox, countByTab, INBOX_TABS, type InboxRow, type InboxTab } from "@/features/negotiation/inbox";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { useClientInboxExtras } from "@/services/queries";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatRelative } from "@/utils/format";

const KIND_LABEL: Record<InboxRow["kind"], string> = {
  application: "Gig application",
  inquiry: "Direct request",
  negotiation: "Offer",
  booking: "Booking",
};

const EMPTY: Record<InboxTab, { title: string; description: string }> = {
  all: { title: "Nothing in flight yet", description: "Ask an artist for a quote, or post a gig and let artists come to you." },
  awaiting_you: { title: "Nothing is waiting on you", description: "When an artist replies or sends an offer, it shows up here first." },
  awaiting_artist: { title: "No one is keeping you waiting", description: "Requests and counter-offers you've sent will wait here for an answer." },
  accepted: { title: "No accepted offers yet", description: "Once you accept an offer, the booking and payment step live here." },
  closed: { title: "Nothing closed", description: "Declined, expired and cancelled requests collect here." },
};

export default function ClientApplicationsPage() {
  usePageMeta("Applications and offers");
  const { viewer, gigs, applications, artists, conversations } = useMarketplace();
  const extras = useClientInboxExtras();
  const [tab, setTab] = useState<InboxTab>("all");

  if (!viewer) return null;
  if (extras.isPending) return <PageSkeleton rows={2} />;
  if (extras.isError) {
    return <ErrorState page title="We couldn't load your requests" description={toUserMessage(extras.error, "Check your connection and try again.")} onRetry={() => void extras.refetch()} />;
  }

  const rows = buildClientInbox({
    viewerId: viewer.id,
    gigs,
    applications,
    artists,
    conversations,
    bookings: extras.data.bookings,
    inquiries: extras.data.inquiries,
  });
  const counts = countByTab(rows);
  const shown = tab === "all" ? rows : rows.filter((row) => row.bucket === tab);

  return (
    <div className="space-y-6">
      <PageHeader title="Applications and offers" description="Everything in flight in one place: gig applications, direct requests and live negotiations." />
      <Tabs value={tab} onValueChange={(value) => setTab(value as InboxTab)}>
        <TabsList className="w-full justify-start overflow-x-auto">
          {INBOX_TABS.map((item) => (
            <TabsTrigger key={item.id} value={item.id}>
              {item.label} <span className="ml-1.5 type-caption tabular-nums text-ink-secondary">{counts[item.id]}</span>
            </TabsTrigger>
          ))}
        </TabsList>

      <TabsContent value={tab} className="mt-4">
      {shown.length ? (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface" aria-label={INBOX_TABS.find((item) => item.id === tab)?.label}>
          {shown.map((row) => (
            <li key={row.key} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="truncate type-body text-ink">
                  <span className="font-medium">{row.artistName}</span>
                  <span className="text-ink-secondary"> · {row.title}</span>
                </p>
                <p className="type-body-sm text-ink-secondary">{row.nextAction}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-2 type-caption text-ink-secondary">
                  <span>{KIND_LABEL[row.kind]}</span>
                  <span aria-hidden>·</span>
                  <span>{formatRelative(row.updatedAt)}</span>
                  {row.deadline && <ExpiryChip until={row.deadline.until} kind={row.deadline.kind} />}
                </p>
              </div>
              <Button asChild size="sm" variant={row.bucket === "awaiting_you" ? "default" : "outline"}>
                <Link to={row.href}>
                  {row.bucket === "awaiting_you" ? "Respond" : "Open"} <ArrowRight aria-hidden />
                  <span className="sr-only"> {row.artistName}, {row.title}</span>
                </Link>
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={UsersThree}
          title={EMPTY[tab].title}
          description={EMPTY[tab].description}
          action={tab === "all" || tab === "awaiting_artist" ? { label: "Find artists", to: "/explore" } : undefined}
          secondaryAction={tab === "all" ? { label: "Post a gig", to: "/client/gigs/new" } : undefined}
        />
      )}
      </TabsContent>
      </Tabs>
    </div>
  );
}

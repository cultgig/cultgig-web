import { lazy, Suspense, useMemo, useState } from "react";
import { BookmarkSimple } from "@phosphor-icons/react";
import { toast } from "sonner";
import { ArtistCard } from "@/components/marketplace/ArtistCard";
import { InquiryDialog } from "@/components/marketplace/InquiryDialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/shared/primitives";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { Skeleton } from "@/components/ui/skeleton";
import { toUserMessage } from "@/domain/errors";
import { DAILY_INQUIRY_LIMIT } from "@/domain/inquiries";
import { MAX_BULK_QUOTES, MAX_COMPARED_ARTISTS, type SavedArtistCard } from "@/domain/publicProfile";

import { usePageMeta } from "@/hooks/usePageMeta";
import { useSavedArtists } from "@/services/queries";
import { useMarketplace } from "@/state/MarketplaceContext";

// The comparison table is only needed once someone compares, so it loads then.
const ComparisonPanel = lazy(async () => ({ default: (await import("@/features/saved/ComparisonPanel")).ComparisonPanel }));

export default function ClientSavedArtistsPage() {
  usePageMeta("Saved artists");
  const { run } = useMarketplace();
  const query = useSavedArtists();
  const [selected, setSelected] = useState<string[]>([]);
  const [queue, setQueue] = useState<SavedArtistCard[]>([]);
  const [queueIndex, setQueueIndex] = useState(0);
  const [queueNote, setQueueNote] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [removed, setRemoved] = useState<string[]>([]);

  const items = useMemo(
    () => (query.data?.pages.flatMap((page) => page.items) ?? []).filter((item) => !removed.includes(item.id)),
    [query.data, removed],
  );
  const hiddenCount = query.data?.pages.reduce((sum, page) => sum + page.hiddenCount, 0) ?? 0;
  const chosen = items.filter((item) => selected.includes(item.id));
  const canQuote = chosen.length >= 1 && chosen.length <= MAX_BULK_QUOTES;
  const canCompare = chosen.length >= 2 && chosen.length <= MAX_COMPARED_ARTISTS;

  if (query.isPending) return <PageSkeleton rows={2} />;
  if (query.isError) {
    return <ErrorState page title="We couldn't load your saved artists" description={toUserMessage(query.error, "Check your connection and try again.")} onRetry={() => void query.refetch()} />;
  }

  const toggleSelected = (id: string, on: boolean) => {
    setComparing(false);
    setSelected((current) => (on ? [...current, id] : current.filter((value) => value !== id)));
  };

  const remove = async (item: SavedArtistCard) => {
    const done = await run((b) => b.market.toggleSavedArtist(item.id, false), { silent: false });
    if (done === undefined) return;
    setSelected((current) => current.filter((id) => id !== item.id));
    setRemoved((current) => [...current, item.id]);
    toast(`Removed ${item.displayName}`, {
      action: {
        label: "Undo",
        onClick: () => void run((b) => b.market.toggleSavedArtist(item.id, true), { success: `${item.displayName} is saved again` })
          .then((saved) => { if (saved) setRemoved((current) => current.filter((id) => id !== item.id)); }),
      },
    });
  };

  const startQuotes = () => {
    setQueueNote(null);
    setQueue(chosen.slice(0, MAX_BULK_QUOTES));
    setQueueIndex(0);
  };
  const advance = () => {
    setQueueIndex((index) => {
      if (index + 1 >= queue.length) {
        setQueue([]);
        return 0;
      }
      return index + 1;
    });
  };
  const failed = () => {
    setQueue([]);
    setQueueIndex(0);
    setQueueNote(`We stopped there. You can send up to ${DAILY_INQUIRY_LIMIT} new inquiries a day, and only one open inquiry per artist.`);
  };
  const current = queue[queueIndex];

  return (
    <div className="space-y-6">
      <PageHeader title="Saved artists" description="Your shortlist. Compare up to three, or ask several for a quote." />

      {items.length === 0 ? (
        <EmptyState icon={BookmarkSimple} title="You haven't saved any artists" description="Tap the bookmark on an artist card or profile to add them here." action={{ label: "Explore artists", to: "/explore" }} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface-low p-3" role="group" aria-label="Actions for selected artists">
            <p className="mr-auto type-body-sm text-ink-secondary" aria-live="polite">
              {chosen.length === 0 ? "Select artists to compare or request quotes." : `${chosen.length} selected`}
              {chosen.length > MAX_BULK_QUOTES && ` (up to ${MAX_BULK_QUOTES} for quotes)`}
            </p>
            <Button variant="outline" disabled={!canCompare} onClick={() => setComparing((value) => !value)}>
              {comparing ? "Hide comparison" : `Compare (up to ${MAX_COMPARED_ARTISTS})`}
            </Button>
            <Button disabled={!canQuote || queue.length > 0} onClick={startQuotes}>Request quotes from selected</Button>
          </div>
          {queueNote && <p role="status" className="type-body-sm text-ink-secondary">{queueNote}</p>}
          {current && (
            <p role="status" className="type-body-sm text-ink-secondary">Request {queueIndex + 1} of {queue.length}: {current.displayName}</p>
          )}
          {comparing && canCompare && (
            <Suspense fallback={<Skeleton className="h-64 rounded-xl" />}>
              <ComparisonPanel artists={chosen} />
            </Suspense>
          )}

          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {items.map((item) => (
              <li key={item.id} className="flex flex-col gap-2">
                <ArtistCard artist={item} />
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`pick-${item.id}`}
                      checked={selected.includes(item.id)}
                      disabled={!selected.includes(item.id) && selected.length >= MAX_BULK_QUOTES}
                      onCheckedChange={(on) => toggleSelected(item.id, on === true)}
                    />
                    <Label htmlFor={`pick-${item.id}`} className="type-body-sm text-ink">Select {item.displayName}</Label>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => void remove(item)}>Remove <span className="sr-only">{item.displayName}</span></Button>
                </div>
              </li>
            ))}
          </ul>
          {query.hasNextPage && (
            <Button variant="outline" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
              {query.isFetchingNextPage ? "Loading…" : "Show more"}
            </Button>
          )}
        </>
      )}

      {hiddenCount > 0 && (
        <p className="type-body-sm text-ink-secondary">{hiddenCount} saved {hiddenCount === 1 ? "artist isn't" : "artists aren't"} shown because {hiddenCount === 1 ? "their profile is" : "their profiles are"} no longer available.</p>
      )}

      {current && (
        <InquiryDialog
          key={current.id}
          artist={{ id: current.id, slug: current.slug, displayName: current.displayName, city: current.city }}
          mode="quote"
          open
          onOpenChange={(open) => { if (!open) advance(); }}
          onSent={() => undefined /* closing the dialog moves on to the next artist */}
          onFailed={failed}
        />
      )}
    </div>
  );
}

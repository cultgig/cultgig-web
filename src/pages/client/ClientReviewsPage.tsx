import { useCallback, useEffect, useState } from "react";
import { Star } from "@phosphor-icons/react";
import { ReportDialog } from "@/components/shared/ReportDialog";
import { PageHeader, RatingStars, SectionCard } from "@/components/shared/primitives";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { toUserMessage } from "@/domain/errors";
import { ArtistReply } from "@/features/reviews/ArtistReply";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import type { ClientReviewPage as ClientReviewData, ReviewCursor } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate } from "@/utils/format";

export default function ClientReviewsPage() {
  usePageMeta("Your reviews");
  const { backend } = useMarketplace();
  const [data, setData] = useState<ClientReviewData | null>(null);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async (cursor?: ReviewCursor, append = false) => {
    setError("");
    if (append) setLoadingMore(true);
    try {
      const page = await backend.market.listMyClientReviews(cursor);
      setData((current) => append && current
        ? { items: [...current.items, ...page.items], nextCursor: page.nextCursor }
        : page);
    } catch (cause) {
      setError(toUserMessage(cause));
    } finally {
      setLoadingMore(false);
    }
  }, [backend]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="space-y-6">
      <PageHeader title="Your reviews" description="Reviews you’ve left for artists, including their replies." />
      {!data ? (
        error ? <ErrorState description={error} onRetry={() => void load()} /> : <PageSkeleton rows={2} />
      ) : !data.items.length ? (
        <EmptyState
          icon={Star}
          title="No reviews yet"
          description="After a completed booking, share what it was like working with the artist."
          action={{ label: "View bookings", to: "/client/bookings" }}
        />
      ) : (
        <div className="space-y-4">
          {data.items.map((review) => (
            <SectionCard
              key={review.id}
              title={review.artistName}
              actions={<span className="type-caption text-ink-secondary">{formatDate(review.createdAt)}</span>}
            >
              <div className="space-y-3">
                {review.artistSlug && <Link to={`/artists/${review.artistSlug}`} className="type-label text-brand hover:underline">View artist profile</Link>}
                <RatingStars value={review.rating} />
                <p className="whitespace-pre-wrap type-body text-ink-secondary">{review.text}</p>
                {review.text.includes("••••") && (
                  <p className="type-caption text-ink-secondary">Contact details were hidden to protect your privacy.</p>
                )}
                {review.reply ? (
                  <ArtistReply name={review.artistName} reply={review.reply} />
                ) : (
                  <p className="type-caption text-ink-secondary">No reply yet.</p>
                )}
                <div className="flex flex-wrap items-center gap-4">
                  <Button asChild size="sm" variant="outline">
                    <Link to={`/bookings/${review.bookingId}`}>View booking</Link>
                  </Button>
                  {review.reply && (
                    <ReportDialog
                      targetType="review"
                      targetId={review.id}
                      targetLabel="artist reply"
                      reasonOptions={["Inappropriate or abusive reply", "Contains personal information", "Something else"]}
                      trigger={<Button size="sm" variant="link" className="px-0">Report this reply</Button>}
                    />
                  )}
                </div>
              </div>
            </SectionCard>
          ))}
          {error && <ErrorState description={error} onRetry={() => void load(data.nextCursor ?? undefined, true)} />}
          {data.nextCursor && (
            <Button
              variant="outline"
              disabled={loadingMore}
              onClick={() => void load(data.nextCursor ?? undefined, true)}
            >
              {loadingMore ? "Loading…" : "Load more reviews"}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

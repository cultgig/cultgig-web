import { useState } from "react";
import { Star } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader, RatingStars } from "@/components/shared/primitives";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/shared/states";
import { canWriteReply, REPLY_TEXT_MAX, REPORT_REASON_MAX } from "@/domain/reviews";
import { ArtistReply } from "@/features/reviews/ArtistReply";
import { NO_REVIEWS_YET } from "@/features/reviews/ReviewSummaryCard";
import { useMyReviews } from "@/features/reviews/useMyReviews";
import { usePageMeta } from "@/hooks/usePageMeta";
import type { MyReview } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate } from "@/utils/format";

function ReviewCard({ review, onChange }: { review: MyReview; onChange: (patch: Partial<MyReview>) => void }) {
  const { run, viewer, myArtistProfile } = useMarketplace();
  const [open, setOpen] = useState<"reply" | "report" | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const canReply = canWriteReply(review.repliedAt ? new Date(review.repliedAt) : null, new Date());
  const name = myArtistProfile?.displayName ?? viewer?.displayName ?? "you";

  const start = (form: "reply" | "report") => {
    setDraft(form === "reply" ? review.reply : "");
    setOpen(form);
  };

  const save = async () => {
    setSaving(true);
    const done = open === "reply"
      ? await run(async (b) => {
          onChange(await b.market.replyToReview(review.id, draft));
          return true;
        }, { success: "Reply posted" })
      : await run(async (b) => {
          await b.market.reportReview(review.id, draft);
          onChange({ reported: true });
          return true;
        }, { success: "Sent to our team" });
    setSaving(false);
    if (done) setOpen(null);
  };

  return (
    <li className="rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-center gap-2">
        <RatingStars value={review.rating} />
        <span className="type-label text-ink">{review.reviewerName}</span>
        <span className="type-caption text-ink-secondary">{formatDate(review.createdAt)}</span>
      </div>
      {review.text && <p className="mt-2 whitespace-pre-wrap type-body text-ink-secondary">{review.text}</p>}
      <ArtistReply name={name} reply={review.reply} />

      {open ? (
        <div className="mt-3 space-y-2">
          <Textarea
            rows={3}
            value={draft}
            maxLength={open === "reply" ? REPLY_TEXT_MAX : REPORT_REASON_MAX}
            onChange={(event) => setDraft(event.target.value)}
            aria-label={open === "reply" ? "Your reply" : "What's wrong with this review?"}
            placeholder={open === "reply" ? "Your reply is public. You can edit it for 24 hours." : "Tell our team what's wrong with this review."}
          />
          <div className="flex gap-2">
            <Button size="sm" disabled={saving || !draft.trim()} onClick={() => void save()}>
              {open === "reply" ? "Post reply" : "Send report"}
            </Button>
            <Button size="sm" variant="ghost" disabled={saving} onClick={() => setOpen(null)}>Cancel</Button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {canReply && (
            <Button size="sm" variant="outline" onClick={() => start("reply")}>{review.reply ? "Edit reply" : "Reply"}</Button>
          )}
          {review.reported ? (
            <p className="type-caption text-ink-secondary">Reported. It stays public while our team checks it.</p>
          ) : (
            <Button size="sm" variant="link" className="px-0" onClick={() => start("report")}>Report</Button>
          )}
        </div>
      )}
    </li>
  );
}

export default function ArtistReviewsPage() {
  usePageMeta("Reviews");
  const { data, error, loading, load, replace } = useMyReviews();

  return (
    <div className="space-y-6">
      <PageHeader title="Reviews" description="Clients with a completed booking can review you. You can reply to each review once." />
      {!data ? (
        error ? <ErrorState description={error} onRetry={() => void load()} /> : <PageSkeleton rows={2} />
      ) : !data.items.length ? (
        <EmptyState icon={Star} title={NO_REVIEWS_YET} />
      ) : (
        <>
          <RatingStars value={data.ratingAvg} count={data.ratingCount} size={20} />
          <ul className="space-y-3">
            {data.items.map((review) => (
              <ReviewCard key={review.id} review={review} onChange={(patch) => replace(review.id, patch)} />
            ))}
          </ul>
          {error && <p role="alert" className="type-body-sm text-status-error">{error}</p>}
          {data.nextCursor && (
            <Button variant="outline" disabled={loading} onClick={() => void load(data.nextCursor ?? undefined)}>
              {loading ? "Loading…" : "Load more reviews"}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

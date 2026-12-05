import { RatingStars, SectionCard } from "@/components/shared/primitives";
import { Link } from "@/lib/router";
import { formatDate } from "@/utils/format";
import { useMyReviews } from "./useMyReviews";

export const NO_REVIEWS_YET = "Your first review appears after your first completed booking";

export function ReviewSummaryCard() {
  const { data, error, load } = useMyReviews();
  return (
    <SectionCard title="Reviews" actions={<Link to="/artist/reviews" className="type-label text-brand">All reviews</Link>}>
      {error ? (
        <p role="alert" className="type-body-sm text-status-error">
          {error} <button type="button" className="underline" onClick={() => void load()}>Try again</button>
        </p>
      ) : !data ? (
        <p className="type-body-sm text-ink-secondary">Loading…</p>
      ) : !data.ratingCount ? (
        <p className="type-body-sm text-ink-secondary">{NO_REVIEWS_YET}</p>
      ) : (
        <>
          <RatingStars value={data.ratingAvg} count={data.ratingCount} size={20} />
          <ul className="mt-2 divide-y divide-line">
            {data.items.slice(0, 3).map((review) => (
              <li key={review.id} className="py-2.5">
                <div className="flex items-center gap-2">
                  <RatingStars value={review.rating} />
                  <span className="type-caption text-ink-secondary">{formatDate(review.createdAt)}</span>
                </div>
                {review.text && <p className="line-clamp-2 type-body-sm text-ink-secondary">{review.text}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </SectionCard>
  );
}

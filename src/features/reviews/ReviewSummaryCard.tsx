import { RatingStars, SectionCard } from "@/components/shared/primitives";
import { Link } from "@/lib/router";
import type { ArtistDashboard } from "@/services/backend/types";
import { formatDate } from "@/utils/format";

export const NO_REVIEWS_YET = "Your first review appears after your first completed booking";

export function ReviewSummaryCard({ reviews }: { reviews: ArtistDashboard["reviews"] }) {
  return (
    <SectionCard title="Reviews" actions={<Link to="/artist/reviews" className="type-label text-brand touch:inline-flex touch:min-h-11 touch:min-w-11 touch:items-center">All reviews</Link>}>
      {!reviews.ratingCount ? (
        <p className="type-body-sm text-ink-secondary">{NO_REVIEWS_YET}</p>
      ) : (
        <>
          <RatingStars value={reviews.ratingAvg} count={reviews.ratingCount} size={20} />
          <ul className="mt-2 divide-y divide-line">
            {reviews.latest.map((review) => (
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

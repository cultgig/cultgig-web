import { useState } from "react";
import { ArtistSignals } from "@/components/marketplace/ArtistSignals";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarCheck, ChatCircleText, CheckCircle, Flag, MapPin, Translate, GlobeHemisphereEast, Briefcase } from "@phosphor-icons/react";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { InquiryDialog } from "@/components/marketplace/InquiryDialog";
import { SaveArtistButton } from "@/components/marketplace/ArtistCard";
import { RatingStars, UserAvatar } from "@/components/shared/primitives";
import { ReportDialog } from "@/components/shared/ReportDialog";
import { SafeImage } from "@/components/shared/SafeImage";
import { EmptyState, ErrorState, NotFoundState, PageSkeleton } from "@/components/shared/states";
import { categoryLabel } from "@/data/categories";
import { DomainError, toUserMessage } from "@/domain/errors";
import { formatPaise } from "@/domain/money";
import type { PublicArtistProfileDto } from "@/domain/publicProfile";
import { ArtistReply } from "@/features/reviews/ArtistReply";
import { appConfig } from "@/config/env";
import { artistJsonLd, artistMetaDescription, artistPageTitle, artistShareImage } from "@/domain/seo";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { queryKeys } from "@/services/queries/keys";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate } from "@/utils/format";
import { AvailabilityCalendar } from "./AvailabilityCalendar";
import { clientFeeLine } from "./feeLine";
import { publicImage } from "./images";
import { PortfolioGallery } from "./PortfolioGallery";

export function useArtistProfile(slug: string) {
  const { backend } = useMarketplace();
  return useQuery<PublicArtistProfileDto>({
    queryKey: queryKeys.artistProfile(slug),
    queryFn: () => backend.market.getPublicArtistProfile(slug),
    staleTime: 60_000,
    retry: (count, error) => !(error instanceof DomainError && error.code === "not_found") && count < 1,
  });
}

function travelSentence(profile: PublicArtistProfileDto): string {
  const { mode, radiusKm, cities } = profile.travel;
  const base = mode === "remote" ? "Works remotely" : mode === "flexible" || mode === "both" ? "Works on-site and remotely" : "Works on-site";
  const radius = radiusKm > 0 ? `, up to ${radiusKm} km from ${profile.city}` : ` in ${profile.city}`;
  return `${base}${mode === "remote" ? "" : radius}${cities.length ? `, including ${cities.join(", ")}` : ""}.`;
}

function ActionPanel({ profile }: { profile: PublicArtistProfileDto }) {
  const target = {
    id: profile.id,
    slug: profile.slug,
    displayName: profile.displayName,
    city: profile.city,
    unavailableDates: Object.entries(profile.availability).filter(([, open]) => !open).map(([date]) => date),
  };
  const fromPaise = profile.services.length ? Math.min(...profile.services.map((s) => s.fromPricePaise)) : null;
  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-5 shadow-sm lg:sticky lg:top-[calc(var(--header-height)+16px)]" data-testid="action-panel">
      <div>
        <p className="type-caption text-ink-secondary">Pricing</p>
        <p className="type-h2 text-ink-strong">{fromPaise === null ? "Quote on request" : `From ${formatPaise(fromPaise)}`}</p>
        <p className="type-caption text-ink-secondary">{clientFeeLine()}</p>
      </div>
      <div className="flex flex-col gap-2">
        <InquiryDialog artist={target} mode="quote" trigger={<Button size="lg">Request a quote</Button>} />
        <InquiryDialog artist={target} trigger={<Button size="lg" variant="outline"><ChatCircleText aria-hidden /> Message</Button>} />
        <SaveArtistButton artistId={profile.id} withLabel className="min-h-11 w-full justify-center" />
      </div>
      <ReportDialog
        targetType="profile"
        targetId={profile.id}
        targetLabel="this profile"
        trigger={<Button variant="ghost" size="sm" className="w-full"><Flag aria-hidden /> Report this profile</Button>}
      />
    </div>
  );
}

export function ClientArtistProfile({ slug }: { slug: string }) {
  const { backend } = useMarketplace();
  const queryClient = useQueryClient();
  const { data, isPending, error, refetch } = useArtistProfile(slug);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [loadingReviews, setLoadingReviews] = useState(false);
  usePageMeta(
    data ? artistPageTitle(data) : "Artist profile",
    data ? artistMetaDescription(data) : undefined,
    data ? {
      path: `/artists/${data.slug}`,
      type: "profile",
      image: artistShareImage(data.coverPublicId, appConfig.cloudinaryCloudName),
      jsonLd: artistJsonLd({ siteUrl: appConfig.siteUrl, profile: data, image: artistShareImage(data.coverPublicId, appConfig.cloudinaryCloudName) }),
    } : { noindex: !isPending },
  );

  if (isPending) return <PageSkeleton rows={1} />;
  if (error instanceof DomainError && error.code === "not_found") {
    return <NotFoundState title="This artist profile isn't available" description="The artist may have hidden their profile or changed its address. Explore other artists in the same category." backTo="/explore" backLabel="Explore artists" />;
  }
  if (error || !data) {
    return <ErrorState page title="We couldn't load this profile" description={toUserMessage(error, "Check your connection and try again.")} onRetry={() => void refetch()} />;
  }

  const profile = data;
  const patch = (update: (current: PublicArtistProfileDto) => PublicArtistProfileDto) =>
    queryClient.setQueryData<PublicArtistProfileDto>(queryKeys.artistProfile(slug), (current) => (current ? update(current) : current));

  const loadMorePortfolio = async () => {
    const cursor = profile.portfolio.nextCursor;
    if (!cursor) return;
    const { portfolio: page } = await backend.market.getPublicArtistProfile(slug, { portfolioCursor: cursor });
    patch((current) => ({ ...current, portfolio: { items: [...current.portfolio.items, ...page.items], nextCursor: page.nextCursor } }));
  };

  const loadMoreReviews = async () => {
    const cursor = profile.reviews.nextCursor;
    if (!cursor || loadingReviews) return;
    setLoadingReviews(true);
    setReviewError(null);
    try {
      const { reviews: page } = await backend.market.getPublicArtistProfile(slug, { reviewCursor: cursor });
      patch((current) => ({ ...current, reviews: { items: [...current.reviews.items, ...page.items], nextCursor: page.nextCursor } }));
    } catch (failure) {
      setReviewError(toUserMessage(failure, "Couldn't load more reviews. Check your connection and try again."));
    } finally {
      setLoadingReviews(false);
    }
  };

  const cover = publicImage(profile.coverPublicId, 1080);
  const rating = profile.ratingCount > 0 ? { average: profile.ratingAvg, count: profile.ratingCount } : null;

  return (
    <main id="main-content" className="pb-24 lg:pb-14">
      <div className="page-container">
        <Breadcrumb className="py-4">
          <BreadcrumbList>
            <BreadcrumbItem><BreadcrumbLink asChild><Link to="/explore">Explore</Link></BreadcrumbLink></BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem><BreadcrumbLink asChild><Link to={`/categories/${profile.primaryCategory}`}>{categoryLabel(profile.primaryCategory)}</Link></BreadcrumbLink></BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem><BreadcrumbPage>{profile.displayName}</BreadcrumbPage></BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        <header>
          <div className="relative h-44 overflow-hidden rounded-2xl bg-surface-container sm:h-72">
            <SafeImage src={cover} alt={`${profile.displayName} cover`} width={1080} height={360} loading="eager" {...{ fetchpriority: "high" }} className="size-full object-cover" />
          </div>
          <div className="flex items-end gap-4">
            <UserAvatar name={profile.displayName} src={publicImage(profile.avatarPublicId, 320)} className="-mt-12 ml-4 size-24 border-4 border-surface shadow-md sm:-mt-14 sm:ml-6 sm:size-28" />
          </div>
          <div className="mt-4 space-y-2">
            <h1 className="type-title text-ink-strong">{profile.displayName}</h1>
            {profile.tagline && <p className="max-w-2xl type-body-lg text-ink-secondary">{profile.tagline}</p>}
            <ul className="flex flex-wrap gap-x-5 gap-y-2 type-body-sm text-ink-secondary">
              <li>{categoryLabel(profile.primaryCategory)}</li>
              <li className="flex items-center gap-1.5"><MapPin size={16} aria-hidden /> {profile.city}</li>
              <li>{rating ? <RatingStars value={rating.average} count={rating.count} /> : "No reviews yet"}</li>
              <li>{profile.responseLabel}</li>
              {profile.completedBookings > 0 && (
                <li className="flex items-center gap-1.5"><Briefcase size={16} aria-hidden /> {profile.completedBookings} completed {profile.completedBookings === 1 ? "booking" : "bookings"} on Cultgig</li>
              )}
            </ul>
            <ArtistSignals signals={profile.signals} />
          </div>
        </header>

        <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-12">
          <div className="min-w-0 space-y-10">
            <section aria-labelledby="about-heading" className="space-y-3">
              <h2 id="about-heading" className="type-h3 text-ink">About</h2>
              <p className="whitespace-pre-line type-body text-ink-secondary">{profile.bio || "This artist hasn't written a bio yet."}</p>
              <ul className="grid gap-2 type-body-sm text-ink-secondary sm:grid-cols-2">
                <li className="flex gap-2"><Translate size={16} className="mt-0.5 shrink-0" aria-hidden /> {profile.languages.length ? profile.languages.join(", ") : "Languages not listed"}</li>
                <li className="flex gap-2"><GlobeHemisphereEast size={16} className="mt-0.5 shrink-0" aria-hidden /> {travelSentence(profile)}</li>
              </ul>
            </section>

            <section aria-labelledby="services-heading" className="space-y-3">
              <h2 id="services-heading" className="type-h3 text-ink">Services</h2>
              {profile.services.length ? (
                <ul className="space-y-3">
                  {profile.services.map((service) => (
                    <li key={service.id} className="rounded-xl border border-line bg-surface p-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <h3 className="type-h4 text-ink">{service.title}</h3>
                        <p className="type-h4 text-ink">From {formatPaise(service.fromPricePaise)} <span className="type-caption text-ink-secondary">{service.unit}</span></p>
                      </div>
                      {service.inclusions.length > 0 && (
                        <ul className="mt-3 grid gap-1 sm:grid-cols-2" aria-label={`Included in ${service.title}`}>
                          {service.inclusions.map((item) => (
                            <li key={item} className="flex gap-2 type-body-sm text-ink"><CheckCircle size={16} className="mt-0.5 shrink-0 text-status-success" aria-hidden /> {item}</li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact title="No services listed yet" description="You can still describe what you need in a quote request." />
              )}
            </section>

            <section aria-labelledby="portfolio-heading" className="space-y-3">
              <h2 id="portfolio-heading" className="type-h3 text-ink">Portfolio</h2>
              <PortfolioGallery items={profile.portfolio.items} hasMore={profile.portfolio.nextCursor !== null} onLoadMore={loadMorePortfolio} />
            </section>

            <section aria-labelledby="reviews-heading" className="space-y-3">
              <h2 id="reviews-heading" className="type-h3 text-ink">Reviews</h2>
              {rating && <div className="rounded-xl border border-line bg-surface-low p-4"><RatingStars value={rating.average} count={rating.count} size={20} /></div>}
              {profile.reviews.items.length ? (
                <ul className="space-y-3">
                  {profile.reviews.items.map((review) => (
                    <li key={review.id} className="rounded-xl border border-line p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <RatingStars value={review.rating} />
                          <span className="inline-flex items-center gap-1 type-caption text-status-success"><CalendarCheck size={14} aria-hidden /> Verified booking</span>
                        </div>
                        <ReportDialog targetType="review" targetId={review.id} targetLabel="this review" trigger={<Button variant="ghost" size="sm">Report review</Button>} />
                      </div>
                      <p className="mt-2 whitespace-pre-wrap type-body text-ink-secondary">{review.text}</p>
                      <p className="mt-1 type-caption text-ink-secondary">{formatDate(review.createdAt)}</p>
                      <ArtistReply name={profile.displayName} reply={review.artistReply} />
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact title="No reviews yet" description="Reviews come only from clients with a completed booking, so new artists start with none." />
              )}
              {reviewError && <p role="alert" className="type-body-sm text-status-error">{reviewError}</p>}
              {profile.reviews.nextCursor && (
                <Button variant="outline" disabled={loadingReviews} onClick={() => void loadMoreReviews()}>{loadingReviews ? "Loading…" : "Load more reviews"}</Button>
              )}
            </section>

            <section aria-labelledby="availability-heading" className="space-y-3">
              <h2 id="availability-heading" className="type-h3 text-ink">Availability</h2>
              <AvailabilityCalendar availability={profile.availability} />
              <p className="type-caption text-ink-secondary">You choose your date in the quote request. The artist confirms it.</p>
            </section>
          </div>

          <aside className="hidden lg:block" aria-label="Contact and pricing"><ActionPanel profile={profile} /></aside>
        </div>
      </div>

      <div className="action-bar pb-safe fixed inset-x-0 bottom-0 z-header border-t border-line bg-surface p-3 lg:hidden" aria-label="Quick actions">
        <div className="flex gap-2">
          <InquiryDialog
            artist={{ id: profile.id, slug: profile.slug, displayName: profile.displayName, city: profile.city, unavailableDates: Object.entries(profile.availability).filter(([, open]) => !open).map(([date]) => date) }}
            mode="quote"
            trigger={<Button size="lg" className="min-w-0 flex-1">Request a quote</Button>}
          />
          <SaveArtistButton artistId={profile.id} withLabel />
        </div>
      </div>
    </main>
  );
}

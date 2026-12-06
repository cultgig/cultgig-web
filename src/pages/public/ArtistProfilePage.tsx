import { ClientArtistProfile } from "@/features/profile/ClientArtistProfile";
import { ArtistReply } from "@/features/reviews/ArtistReply";
import { useEffect, useState } from "react";
import {
  CalendarCheck,
  ChatCircleText,
  CheckCircle,
  Flag,
  GlobeHemisphereEast,
  LinkSimple,
  MapPin,
  MinusCircle,
  MusicNotes,
  PencilSimple,
  Translate,
  UsersThree,
  VideoCamera,
} from "@phosphor-icons/react";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArtistCard, priceLabel, SaveArtistButton } from "@/components/marketplace/ArtistCard";
import { CategoryIcon } from "@/components/marketplace/CategoryIcon";
import { InquiryDialog } from "@/components/marketplace/InquiryDialog";
import { DemoBadge } from "@/components/shared/StatusBadge";
import { RatingStars, UserAvatar } from "@/components/shared/primitives";
import { ReportDialog } from "@/components/shared/ReportDialog";
import { SafeImage } from "@/components/shared/SafeImage";
import { EmptyState, ErrorState, NotFoundState, PageSkeleton } from "@/components/shared/states";
import { categoryLabel } from "@/data/categories";
import { formatInr } from "@/domain/money";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import { useArtistSearch } from "@/features/discovery/useArtistSearch";
import { DomainError, toUserMessage } from "@/domain/errors";
import type { PublicArtistResult } from "@/services/backend/types";
import type { PortfolioItem } from "@/types/marketplace";
import { formatDate, toDateOnly } from "@/utils/format";

const workingModeLabel = { on_site: "On-site", remote: "Remote", both: "On-site and remote" } as const;

function socialHref(value: string | undefined, hosts: string[], baseUrl?: string): string | null {
  if (!value?.trim()) return null;
  const raw = value.trim();
  if (baseUrl && !/^https:\/\//i.test(raw)) {
    return `${baseUrl}${encodeURIComponent(raw.replace(/^@/, ""))}`;
  }
  try {
    const url = new URL(raw);
    const hostname = url.hostname.toLowerCase();
    const isIpAddress = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(":");
    if (
      url.protocol !== "https:"
      || (hosts.length > 0 && !hosts.includes(hostname))
      || (hosts.length === 0 && (!hostname.includes(".") || hostname === "localhost" || isIpAddress))
      || url.username
      || url.password
    ) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function PortfolioTile({ item, onOpen }: { item: PortfolioItem; onOpen: () => void }) {
  if (item.type === "link") {
    return (
      <a
        href={item.mediaUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="group relative flex aspect-[4/3] flex-col items-center justify-center overflow-hidden rounded-xl border border-line bg-surface-container text-center focus-visible:outline-2"
      >
        {item.posterUrl
          ? <SafeImage src={item.posterUrl} alt="" width={640} height={480} className="absolute inset-0 size-full object-cover" />
          : <LinkSimple size={32} aria-hidden />}
        <span className="relative rounded-full bg-overlay-scrim px-3 py-2 type-label text-ink-inverse">Open link ↗</span>
        <span className="absolute inset-x-0 bottom-0 bg-surface/90 p-3 text-left">
          <span className="block truncate type-label text-ink">{item.title}</span>
          {item.caption && <span className="block line-clamp-1 type-caption text-ink-secondary">{item.caption}</span>}
        </span>
      </a>
    );
  }
  return (
    <button type="button" onClick={onOpen} className="group relative overflow-hidden rounded-xl border border-line bg-surface-container text-left focus-visible:outline-2">
      {item.type === "image" ? (
        <SafeImage src={item.mediaUrl} alt={item.title} width={640} height={480} className="aspect-[4/3] w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
      ) : (
        <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 text-ink-secondary">
          {item.type === "audio" ? <MusicNotes size={32} aria-hidden /> : <VideoCamera size={32} aria-hidden />}
          <span className="type-label-sm">{item.type === "audio" ? "Audio sample" : "Video sample"}</span>
        </div>
      )}
      <div className="p-3">
        <p className="truncate type-label text-ink">{item.title}</p>
        {item.caption && <p className="line-clamp-1 type-caption text-ink-secondary">{item.caption}</p>}
      </div>
    </button>
  );
}

function OwnerProfilePreview({ slug }: { slug: string }) {
  const { backend } = useMarketplace();
  const [result, setResult] = useState<PublicArtistResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<"not_found" | string | null>(null);
  const [retry, setRetry] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    setResult(null);
    void backend.market.getPublicArtist(slug).then((response) => {
      if (active) setResult(response);
    }).catch((error: unknown) => {
      if (!active) return;
      setLoadError(error instanceof DomainError && error.code === "not_found"
        ? "not_found"
        : toUserMessage(error, "We couldn't load this artist profile. Check your connection and try again."));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [backend, retry, slug]);

  const publicProfile = result?.artist;
  const similarSearch = useArtistSearch(publicProfile ? { category: publicProfile.primaryCategory, sort: "best", limit: 4 } : null);
  const artist = publicProfile
    ? { ...publicProfile, isSample: false, published: true, createdAt: "", updatedAt: "" }
    : undefined;
  usePageMeta(artist ? `${artist.displayName}, ${categoryLabel(artist.primaryCategory)}` : "Artist not found", artist?.tagline);
  const [lightbox, setLightbox] = useState<PortfolioItem | null>(null);

  if (loading) return <PageSkeleton rows={1} />;
  if (loadError && loadError !== "not_found") {
    return <ErrorState page title="We couldn't load this profile" description={loadError} onRetry={() => setRetry((value) => value + 1)} />;
  }
  if (!artist) {
    return <NotFoundState title="This artist profile isn't available" description="The artist may have hidden their profile or changed its address. Explore other artists in the same category." backTo="/explore" backLabel="Explore artists" />;
  }

  const isOwner = artist.viewerIsOwner === true;
  const artistReviews = result?.reviews ?? [];
  const rating = artist.ratingCount > 0 ? { average: artist.ratingAvg, count: artist.ratingCount } : null;
  const similar = similarSearch.items.filter((a) => a.id !== artist.id).slice(0, 3);
  const availableDates = new Set(artist.availableDates);
  const socials = [
    { label: "Instagram", href: socialHref(artist.socials?.instagram, ["instagram.com", "www.instagram.com"], "https://www.instagram.com/") },
    { label: "YouTube", href: socialHref(artist.socials?.youtube, ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"], "https://www.youtube.com/") },
    { label: "Website", href: socialHref(artist.socials?.website, [], undefined) },
  ].filter((social): social is { label: string; href: string } => social.href !== null);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  async function loadMoreReviews() {
    if (!result?.nextCursor || loadingMore) return;
    setLoadingMore(true);
    setReviewError(null);
    try {
      const next = await backend.market.getPublicArtist(slug, result.nextCursor);
      setResult((current) => current ? {
        ...next,
        reviews: [...current.reviews, ...next.reviews],
      } : next);
    } catch (error) {
      setReviewError(toUserMessage(error, "Couldn't load more reviews. Check your connection and try again."));
    } finally {
      setLoadingMore(false);
    }
  }

  const ctas = (
    <div className="flex gap-2 *:min-w-0 *:flex-1 max-lg:*:px-2 lg:flex-col">
      {isOwner ? (
        <Button asChild size="lg">
          <Link to="/artist/profile">
            <PencilSimple aria-hidden /> Edit your profile
          </Link>
        </Button>
      ) : (
        <>
          <InquiryDialog artist={artist} mode="quote" trigger={<Button size="lg">Request a quote</Button>} />
          <InquiryDialog
            artist={artist}
            trigger={
              <Button size="lg" variant="outline">
                <ChatCircleText aria-hidden /> Contact artist
              </Button>
            }
          />
        </>
      )}
    </div>
  );

  return (
    <main id="main-content" className="pb-24 lg:pb-14">
      <div className="page-container">
        {isOwner && (
          <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/30 bg-brand-subtle px-4 py-3">
            <p className="type-label text-ink">This is how clients see you</p>
            <Button asChild size="sm" variant="outline"><Link to="/artist/profile/edit">Edit profile</Link></Button>
          </div>
        )}
        <Breadcrumb className="py-4">
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link to="/explore">Explore</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link to={`/categories/${artist.primaryCategory}`}>{categoryLabel(artist.primaryCategory)}</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>{artist.displayName}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        <div className="relative h-44 overflow-hidden rounded-2xl bg-surface-container sm:h-72">
          <SafeImage src={artist.coverUrl} alt={artist.coverAlt} width={1080} height={360} loading="eager" {...{ fetchpriority: "high" }} className="size-full object-cover" />
        </div>
        <div className="flex items-start justify-between gap-4">
          <UserAvatar name={artist.displayName} src={artist.avatarUrl} className="-mt-12 ml-4 size-24 border-4 border-surface shadow-md sm:-mt-14 sm:ml-6 sm:size-28" />
          <div className="flex gap-2 pt-4">
            <SaveArtistButton artistId={artist.id} withLabel />
            {!isOwner && (
              <ReportDialog
                targetType="profile"
                targetId={artist.id}
                targetLabel="this profile"
                trigger={
                  <Button variant="ghost" size="sm" className="touch:min-w-11" aria-label="Report profile">
                    <Flag aria-hidden /> <span className="hidden sm:inline">Report</span>
                  </Button>
                }
              />
            )}
          </div>
        </div>
        <div className="mt-4 space-y-2">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="type-title text-ink-strong">{artist.displayName}</h1>
            {artist.isSample && <DemoBadge />}
            {!artist.published && <span className="rounded-md bg-status-warning-soft px-2 py-0.5 type-label-sm text-status-warning">Draft, only you can see this</span>}
          </div>
          <p className="max-w-2xl type-body-lg text-ink-secondary">{artist.tagline}</p>
        </div>

        <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-12">
          <div className="min-w-0 space-y-8">
            <ul className="flex flex-wrap gap-x-5 gap-y-2 type-body-sm text-ink-secondary">
              <li className="flex items-center gap-1.5">
                <CategoryIcon slug={artist.primaryCategory} size={16} /> {categoryLabel(artist.primaryCategory)}
              </li>
              <li className="flex items-center gap-1.5">
                <MapPin size={16} aria-hidden /> {artist.city}
              </li>
              <li className="flex items-center gap-1.5">
                <UsersThree size={16} aria-hidden /> {artist.artistFormat === "group" ? "Group" : "Solo"}, {artist.experienceYears} years
              </li>
              <li className="flex items-center gap-1.5">
                <Translate size={16} aria-hidden /> {artist.languages.join(", ") || "Languages not listed"}
              </li>
              {rating && (
                <li>
                  <RatingStars value={rating.average} count={rating.count} />
                </li>
              )}
            </ul>

            <Tabs defaultValue="overview">
              <TabsList className="w-full justify-start overflow-x-auto">
                <TabsTrigger value="overview">Overview</TabsTrigger>
                <TabsTrigger value="portfolio">Portfolio ({artist.portfolio.length})</TabsTrigger>
                <TabsTrigger value="services">Services ({artist.packages.length})</TabsTrigger>
                <TabsTrigger value="reviews">Reviews ({artist.ratingCount})</TabsTrigger>
              </TabsList>

              <TabsContent value="overview" className="space-y-6 pt-4">
                <section className="space-y-2">
                  <h2 className="type-h3 text-ink">About</h2>
                  <p className="whitespace-pre-line type-body text-ink-secondary">{artist.bio || "This artist hasn't written a bio yet."}</p>
                </section>
                {socials.length > 0 && (
                  <section className="flex flex-wrap gap-3" aria-label="Artist social links">
                    {socials.map((social) => (
                      <a
                        key={social.label}
                        href={social.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-11 items-center rounded-full border border-line px-4 type-label text-ink hover:border-brand hover:text-brand"
                      >
                        {social.label}
                      </a>
                    ))}
                  </section>
                )}
                {artist.specialties && artist.specialties.length > 0 && (
                  <section className="space-y-2">
                    <h2 className="type-h4 text-ink">Specialities</h2>
                    <ul className="flex flex-wrap gap-2">
                      {artist.specialties.map((specialty) => (
                        <li key={specialty} className="rounded-full bg-surface-low px-3 py-1 type-label-sm text-ink">{specialty}</li>
                      ))}
                    </ul>
                  </section>
                )}
                {artist.secondaryCategories.length > 0 && (
                  <section className="space-y-2">
                    <h2 className="type-h4 text-ink">Also offers</h2>
                    <div className="flex flex-wrap gap-2">
                      {artist.secondaryCategories.map((c) => (
                        <Link key={c} to={`/categories/${c}`} className="rounded-full bg-surface-low px-3 py-1 type-label-sm text-ink hover:bg-surface-container touch:inline-flex touch:min-h-11 touch:min-w-11 touch:items-center">
                          {categoryLabel(c)}
                        </Link>
                      ))}
                    </div>
                  </section>
                )}
                <section className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-xl border border-line p-4">
                    <h2 className="mb-2 flex items-center gap-1.5 type-h4 text-ink">
                      <GlobeHemisphereEast size={18} aria-hidden /> Travel
                    </h2>
                    <p className="type-body-sm text-ink-secondary">
                      {workingModeLabel[artist.workingMode]}. Travels up to {artist.travelRadiusKm} km from {artist.city}
                      {artist.travelCities.length ? `, including ${artist.travelCities.join(", ")}` : ""}.
                    </p>
                  </div>
                  <div className="rounded-xl border border-line p-4">
                    <h2 className="mb-2 type-h4 text-ink">Equipment</h2>
                    <p className="type-body-sm text-ink-secondary">{artist.equipmentNotes || "Discuss equipment needs in your inquiry."}</p>
                  </div>
                </section>
                {artist.portfolio.length > 0 && (
                  <section className="space-y-3">
                    <h2 className="type-h3 text-ink">Featured work</h2>
                    <div className="grid gap-3 sm:grid-cols-3">
                      {artist.portfolio.slice(0, 3).map((p) => (
                        <PortfolioTile key={p.id} item={p} onOpen={() => setLightbox(p)} />
                      ))}
                    </div>
                  </section>
                )}
              </TabsContent>

              <TabsContent value="portfolio" className="pt-4">
                {artist.portfolio.length ? (
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {artist.portfolio.map((p) => (
                      <PortfolioTile key={p.id} item={p} onOpen={() => setLightbox(p)} />
                    ))}
                  </div>
                ) : (
                  <EmptyState compact title="No portfolio items yet" description="Ask the artist for recent work in your inquiry." />
                )}
              </TabsContent>

              <TabsContent value="services" className="space-y-3 pt-4">
                {artist.packages.length ? (
                  artist.packages.map((pkg) => (
                    <article key={pkg.id} className="rounded-xl border border-line bg-surface p-5">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h3 className="type-h4 text-ink">{pkg.title}</h3>
                          <p className="type-caption text-ink-secondary">
                            {pkg.duration}, {workingModeLabel[pkg.format]}
                          </p>
                        </div>
                        <p className="type-h4 text-ink">{pkg.priceInr === null ? "Quote on request" : formatInr(pkg.priceInr)}</p>
                      </div>
                      {pkg.description && <p className="mt-2 type-body-sm text-ink-secondary">{pkg.description}</p>}
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        <ul className="space-y-1">
                          {pkg.inclusions.map((i) => (
                            <li key={i} className="flex gap-2 type-body-sm text-ink">
                              <CheckCircle size={16} className="mt-0.5 shrink-0 text-status-success" aria-hidden /> {i}
                            </li>
                          ))}
                        </ul>
                        <ul className="space-y-1">
                          {pkg.exclusions.map((i) => (
                            <li key={i} className="flex gap-2 type-body-sm text-ink-secondary">
                              <MinusCircle size={16} className="mt-0.5 shrink-0" aria-hidden /> <span><span className="sr-only">Not included: </span>{i}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      {!isOwner && (
                        <InquiryDialog artist={artist} mode="quote" trigger={<Button variant="outline" size="sm" className="mt-4">Request this service</Button>} />
                      )}
                    </article>
                  ))
                ) : (
                  <EmptyState compact title="No services listed yet" description="You can still describe what you need in an inquiry." />
                )}
              </TabsContent>

              <TabsContent value="reviews" className="space-y-4 pt-4">
                {rating && (
                  <div className="rounded-xl border border-line bg-surface-low p-4">
                    <RatingStars value={rating.average} count={rating.count} size={20} />
                  </div>
                )}
                {artistReviews.length ? (
                  artistReviews.map((r) => (
                    <article key={r.id} className="rounded-xl border border-line p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <RatingStars value={r.rating} />
                          <span className="type-label text-ink">{r.reviewerName}</span>
                          <span className="inline-flex items-center gap-1 type-caption text-status-success">
                            <CalendarCheck size={14} aria-hidden /> Verified booking
                          </span>
                        </div>
                        <ReportDialog targetType="review" targetId={r.id} targetLabel="this review" trigger={<Button variant="ghost" size="sm">Report</Button>} />
                      </div>
                      <p className="mt-2 whitespace-pre-wrap type-body text-ink-secondary">{r.text}</p>
                      <p className="mt-1 type-caption text-ink-secondary">{formatDate(r.createdAt)}</p>
                      <ArtistReply name={artist.displayName} reply={r.reply} />
                    </article>
                  ))
                ) : (
                  <EmptyState compact title="No reviews yet" description="Reviews come only from clients with a completed booking, so new artists start with none." />
                )}
                {reviewError && <p role="alert" className="type-body-sm text-status-error">{reviewError}</p>}
                {result?.nextCursor && (
                  <Button variant="outline" disabled={loadingMore} onClick={() => void loadMoreReviews()}>
                    {loadingMore ? "Loading…" : "Load more reviews"}
                  </Button>
                )}
              </TabsContent>
            </Tabs>
          </div>

          <aside className="space-y-4">
            <div className="space-y-4 rounded-xl border border-line bg-surface p-5 shadow-sm lg:sticky lg:top-[calc(var(--header-height)+16px)]">
              <div>
                <p className="type-caption text-ink-secondary">Pricing</p>
                <p className="type-h2 text-ink-strong">{priceLabel(artist)}</p>
                <p className="type-caption text-ink-secondary">Final price is agreed in a versioned offer before booking.</p>
              </div>
              <div className="hidden lg:block">{ctas}</div>
              <div className="border-t border-line pt-4">
                <p className="mb-2 type-label text-ink">Availability</p>
                <Calendar
                  mode="multiple"
                  selected={[]}
                  disabled={(d) => d < today || !availableDates.has(toDateOnly(d))}
                  className="rounded-lg border border-line p-2"
                  aria-label="Availability calendar. Unavailable dates are disabled."
                />
                <p className="mt-2 type-caption text-ink-secondary">Only available dates are selectable. Confirm your date in the inquiry.</p>
              </div>
            </div>
          </aside>
        </div>

        {similar.length > 0 && (
          <section className="mt-14 space-y-4">
            <h2 className="type-h2 text-ink">Similar artists</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {similar.map((a) => (
                <ArtistCard key={a.id} artist={a} />
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Mobile sticky actions */}
      <div className="action-bar pb-safe fixed inset-x-0 bottom-0 z-header border-t border-line bg-surface p-3 lg:hidden">{ctas}</div>

      <Dialog open={Boolean(lightbox)} onOpenChange={(o) => !o && setLightbox(null)}>
        <DialogContent className="sm:max-w-3xl">
          {lightbox && (
            <>
              <DialogHeader>
                <DialogTitle>{lightbox.title}</DialogTitle>
                <DialogDescription>{lightbox.caption}</DialogDescription>
              </DialogHeader>
              {lightbox.type === "image" ? (
                <SafeImage src={lightbox.mediaUrl} alt={lightbox.title} width={1080} height={810} className="max-h-[70vh] w-full rounded-lg object-contain" />
              ) : lightbox.type === "audio" ? (
                <audio controls preload="none" src={lightbox.mediaUrl} className="w-full">
                  Your browser can't play this audio sample.
                </audio>
              ) : (
                <video controls preload="none" poster={lightbox.posterUrl} src={lightbox.mediaUrl} className="max-h-[70vh] w-full rounded-lg">
                  Your browser can't play this video sample.
                </video>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </main>
  );
}

/**
 * What a visitor sees is the client decision screen. The artist's own page keeps the owner preview,
 * which can show a draft and links to editing.
 */
export function ArtistProfilePage({ slug }: { slug: string }) {
  const { myArtistProfile } = useMarketplace();
  if (myArtistProfile?.slug === slug) return <OwnerProfilePreview slug={slug} />;
  return <ClientArtistProfile slug={slug} />;
}

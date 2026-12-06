import { useMemo, type ReactNode } from "react";
import { ArrowLeft } from "@phosphor-icons/react";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { ArtistCard } from "@/components/marketplace/ArtistCard";
import { CategoryIcon } from "@/components/marketplace/CategoryIcon";
import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { SafeImage } from "@/components/shared/SafeImage";
import { EmptyState, ErrorState, NotFoundState } from "@/components/shared/states";
import { Skeleton } from "@/components/ui/skeleton";
import { appConfig } from "@/config/env";
import { categoryIntros } from "@/content/categoryIntros";
import { creativeCategories, getCategoryBySlug, type CreativeCategory } from "@/data/categories";
import type { ArtistSearchState } from "@/features/discovery/useArtistSearch";
import { categoryCityPath, categoryCityPages, citySlug, findCategoryCityPage } from "@/domain/locations";
import { breadcrumbJsonLd, truncate } from "@/domain/seo";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { heroImageLoading } from "@/lib/viewport";
import { useMarketplace } from "@/state/MarketplaceContext";
import { useArtistSearch } from "@/features/discovery/useArtistSearch";
import { useSearchFacets } from "@/features/discovery/useSearchFacets";

const groups = ["Music & performance", "Visual & heritage craft", "Styling & beauty", "Production & spaces"] as const;

export function CategoriesIndexPage() {
  usePageMeta("Creative categories", "Browse 15 creative disciplines on Cultgig for celebrations, hospitality venues and brand events.", {
    jsonLd: breadcrumbJsonLd(appConfig.siteUrl, [{ name: "Home", path: "/" }, { name: "Categories", path: "/categories" }]),
  });
  const { facets, loading: facetsLoading } = useSearchFacets();
  const countFor = (slug: string) => facets?.categories.find((item) => item.slug === slug)?.count ?? 0;

  return (
    <main id="main-content" className="page-container space-y-14 py-12 lg:py-16">
      <div className="max-w-2xl space-y-4">
        <h1 className="type-title text-ink-strong">Creative categories</h1>
        <p className="type-body-lg text-ink-secondary">The creative professions behind Indian weddings, venues, brand launches and private commissions.</p>
      </div>
      {groups.map((group) => (
        <section key={group} className="space-y-4" aria-labelledby={`g-${group}`}>
          <h2 id={`g-${group}`} className="border-b border-line pb-3 type-h2 text-ink-strong">
            {group}
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {creativeCategories
              .filter((c) => c.parentGroup === group)
              .map((c) => {
                const n = countFor(c.slug);
                return (
                  <li key={c.slug}>
                    <Link to={`/categories/${c.slug}`} className="group flex h-full flex-col overflow-hidden rounded-xl border border-line bg-surface transition-colors hover:border-line-strong">
                      <div className="overflow-hidden">
                        <SafeImage src={c.imageUrl} alt={c.imageAlt} width={640} height={400} className="aspect-[16/10] w-full object-cover transition-transform duration-enter group-hover:scale-[1.02]" />
                      </div>
                      <div className="flex flex-1 flex-col gap-2 p-5">
                        <div className="flex items-center gap-2">
                          <CategoryIcon slug={c.slug} size={18} className="text-ink-secondary" />
                          <h3 className="type-h4 text-ink-strong">{c.label}</h3>
                        </div>
                        <p className="type-body-sm text-ink-secondary">{c.description}</p>
                        <p className="mt-auto pt-2 type-caption text-ink-secondary" aria-live="polite">{facetsLoading || !facets ? "\u00a0" : n ? `${n} ${n === 1 ? "artist" : "artists"}` : "No artists listed yet"}</p>
                      </div>
                    </Link>
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </main>
  );
}

const PAGE_SIZE = 12;

function useFacetCities(category: CreativeCategory) {
  const { facets } = useSearchFacets();
  return useMemo(() => {
    const ranked = (facets?.cities ?? []).filter((item) => item.count > 0).slice(0, 8).map((item) => item.city);
    return ranked.map((city) => ({
      city,
      to: findCategoryCityPage(category.slug, citySlug(city)) ? categoryCityPath(category.slug, city) : `/explore?category=${category.slug}&city=${encodeURIComponent(city)}`,
    }));
  }, [facets, category.slug]);
}

/** The artists for one category (and city), with the search's own cursor paging behind "Show more". */
function ArtistResults({ search, category, cityLabel }: { search: ArtistSearchState; category: CreativeCategory; cityLabel?: string }) {
  const total = search.approximateCount ?? search.items.length;
  const totalLabel = total >= 500 ? "500+" : String(total);
  return (
    <section className="page-container space-y-5 py-10" aria-labelledby="artists-heading">
      {category.complianceNote && <NoticeBanner tone="warning" title="Before you book">{category.complianceNote}</NoticeBanner>}
      <div className="flex items-end justify-between">
        <h2 id="artists-heading" className="type-h2 text-ink-strong">
          {search.loading ? "Top artists" : `Top ${category.shortLabel.toLowerCase()}${cityLabel ? ` in ${cityLabel}` : ""}`}
        </h2>
        {!search.loading && search.items.length > 0 && (
          <p className="type-body-sm text-ink-secondary" aria-live="polite">{totalLabel} {total === 1 ? "artist" : "artists"}</p>
        )}
      </div>
      {search.error ? (
        <ErrorState title="We couldn't load these artists" description={search.error} onRetry={search.retry} />
      ) : search.loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-80 rounded-xl" />)}
        </div>
      ) : search.items.length ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {search.items.map((a) => <ArtistCard key={a.id} artist={a} />)}
          </div>
          {search.loadMoreError && <p role="alert" className="type-body-sm text-status-error">{search.loadMoreError}</p>}
          <div className="flex flex-wrap items-center gap-4">
            {search.hasMore && (
              <Button variant="outline" onClick={search.loadMore} disabled={search.loadingMore}>
                {search.loadingMore ? "Loading…" : "Show more artists"}
              </Button>
            )}
            <Link to={`/explore?category=${category.slug}${cityLabel ? `&city=${encodeURIComponent(cityLabel)}` : ""}`} className="inline-flex items-center touch:min-h-11 type-label text-brand underline decoration-brand/30 underline-offset-4 transition-colors hover:text-brand-hover hover:decoration-brand">
              Filter and sort
            </Link>
          </div>
        </>
      ) : (
        <EmptyState
          title={`No ${category.shortLabel.toLowerCase()} profiles${cityLabel ? ` in ${cityLabel}` : ""} yet`}
          description="Artists here are still joining. Post a gig and we'll show it to them as they sign up, or browse related categories."
          action={{ label: "Post a gig", to: `/client/gigs/new?category=${category.slug}` }}
          secondaryAction={{ label: "Are you one? Join as an artist", to: "/sign-up?role=artist" }}
        />
      )}
    </section>
  );
}

function PostGigBand({ category, cityLabel }: { category: CreativeCategory; cityLabel?: string }) {
  return (
    <section className="page-container pb-10" aria-labelledby="post-gig-heading">
      <div className="flex flex-col gap-4 rounded-2xl border border-line bg-surface-low p-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 id="post-gig-heading" className="type-h3 text-ink-strong">Not sure whom to pick?</h2>
          <p className="type-body text-ink-secondary">
            Post a gig for {category.shortLabel.toLowerCase()}{cityLabel ? ` in ${cityLabel}` : ""} with your date and budget, and artists send you quotes.
          </p>
        </div>
        <Button asChild size="lg" className="shrink-0">
          <Link to={`/client/gigs/new?category=${category.slug}${cityLabel ? `&city=${encodeURIComponent(cityLabel)}` : ""}`}>Post a gig</Link>
        </Button>
      </div>
    </section>
  );
}

function CityLinks({ category, currentCity }: { category: CreativeCategory; currentCity?: string }) {
  const cities = useFacetCities(category);
  const curated = categoryCityPages.filter((page) => page.category === category.slug && page.city !== currentCity);
  const links = [
    ...curated.map((page) => ({ city: page.city as string, to: categoryCityPath(category.slug, page.city) })),
    ...cities.filter((item) => item.city !== currentCity && !curated.some((page) => page.city === item.city)),
  ];
  if (links.length === 0) return null;
  return (
    <section className="page-container space-y-3 pb-10" aria-labelledby="cities-heading">
      <h2 id="cities-heading" className="type-h3 text-ink">Popular cities</h2>
      <ul className="flex flex-wrap gap-2">
        {links.map((item) => (
          <li key={item.city}>
            <Link to={item.to} className="inline-flex items-center gap-1.5 touch:min-h-11 rounded-full border border-line bg-surface px-3.5 py-2 type-label text-ink hover:bg-surface-low">
              {category.shortLabel} in {item.city}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RelatedCategories({ category }: { category: CreativeCategory }) {
  const related = creativeCategories.filter((c) => c.parentGroup === category.parentGroup && c.slug !== category.slug);
  return (
    <section className="page-container space-y-4 pb-14">
      {related.length > 0 && (
        <>
          <h2 className="type-h3 text-ink">Related categories</h2>
          <div className="flex flex-wrap gap-2">
            {related.map((c) => (
              <Link key={c.slug} to={`/categories/${c.slug}`} className="inline-flex items-center gap-2 touch:min-h-11 rounded-full border border-line bg-surface px-3.5 py-2 type-label text-ink hover:bg-surface-low">
                <CategoryIcon slug={c.slug} size={16} className="text-brand" /> {c.label}
              </Link>
            ))}
          </div>
        </>
      )}
      <Link to="/categories" className="inline-flex items-center gap-1 touch:min-h-11 type-label text-ink-secondary hover:text-ink">
        <ArrowLeft aria-hidden /> All categories
      </Link>
    </section>
  );
}

function CategoryHero({ category, breadcrumb, title, lead, cityLabel, openGigs }: {
  category: CreativeCategory;
  breadcrumb: ReactNode;
  title: string;
  lead: ReactNode;
  cityLabel?: string;
  openGigs: number;
}) {
  return (
    <section className="border-b border-line bg-surface-low">
      <div className="page-container grid items-center gap-8 py-10 lg:grid-cols-2">
        <div className="space-y-4">
          {breadcrumb}
          <h1 className="type-display text-ink-strong">{title}</h1>
          {lead}
          <div className="flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link to={`/explore?category=${category.slug}${cityLabel ? `&city=${encodeURIComponent(cityLabel)}` : ""}`}>Search {category.shortLabel.toLowerCase()}</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link to={`/client/gigs/new?category=${category.slug}${cityLabel ? `&city=${encodeURIComponent(cityLabel)}` : ""}`}>Post a gig</Link>
            </Button>
          </div>
          {openGigs > 0 && <p className="type-body-sm text-ink-secondary">{openGigs} open {openGigs === 1 ? "gig" : "gigs"} in this category right now.</p>}
        </div>
        <SafeImage src={category.imageUrl} alt={category.imageAlt} width={640} height={400} {...heroImageLoading()} className="hidden aspect-[16/10] w-full rounded-2xl object-cover lg:block" />
      </div>
    </section>
  );
}

export function CategoryDetailPage({ slug }: { slug: string }) {
  const category = getCategoryBySlug(slug);
  usePageMeta(
    category ? `${category.label} in India` : "Category not found",
    category ? truncate(`Hire ${category.label.toLowerCase()} across India. ${category.description}`, 160) : undefined,
    category
      ? { path: `/categories/${category.slug}`, jsonLd: breadcrumbJsonLd(appConfig.siteUrl, [{ name: "Home", path: "/" }, { name: "Categories", path: "/categories" }, { name: category.label, path: `/categories/${category.slug}` }]) }
      : { noindex: true },
  );
  const { gigs } = useMarketplace();
  const search = useArtistSearch(category ? { category: category.slug, sort: "best", limit: PAGE_SIZE } : null);
  if (!category) return <NotFoundState title="That category doesn't exist" description="It may have been renamed. Browse all creative categories instead." backTo="/categories" backLabel="All categories" />;
  const openGigs = gigs.filter((g) => g.status === "open" && g.category === category.slug).length;

  return (
    <main id="main-content">
      <CategoryHero
        category={category}
        title={category.label}
        openGigs={openGigs}
        breadcrumb={
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem><BreadcrumbLink asChild><Link to="/categories">Categories</Link></BreadcrumbLink></BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem><BreadcrumbPage>{category.label}</BreadcrumbPage></BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        }
        lead={<p className="type-body-lg text-ink-secondary">{categoryIntros[category.slug]}</p>}
      />
      <ArtistResults search={search} category={category} />
      <CityLinks category={category} />
      <PostGigBand category={category} />
      <RelatedCategories category={category} />
    </main>
  );
}

/** `/categories/:slug/:city`. Only the combinations in `categoryCityPages` exist; anything else is a 404. */
export function CategoryCityPage({ slug, citySegment }: { slug: string; citySegment: string }) {
  const category = getCategoryBySlug(slug);
  const entry = findCategoryCityPage(slug, citySegment);
  const city = entry?.city;
  const search = useArtistSearch(category && city ? { category: category.slug, city, sort: "best", limit: PAGE_SIZE } : null);
  const { gigs } = useMarketplace();
  const empty = !search.loading && !search.error && search.items.length === 0;
  usePageMeta(
    category && city ? `${category.label} in ${city}` : "Page not found",
    category && city ? truncate(`Hire ${category.label.toLowerCase()} based in ${city}. ${entry!.blurb}`, 160) : undefined,
    category && city
      ? {
          path: `/categories/${category.slug}/${citySlug(city)}`,
          // A page with no artists is a thin page: keep it out of the index until it has some.
          noindex: empty,
          jsonLd: breadcrumbJsonLd(appConfig.siteUrl, [
            { name: "Home", path: "/" },
            { name: "Categories", path: "/categories" },
            { name: category.label, path: `/categories/${category.slug}` },
            { name: city, path: `/categories/${category.slug}/${citySlug(city)}` },
          ]),
        }
      : { noindex: true },
  );
  if (!category || !entry || !city) return <NotFoundState title="That page doesn't exist" description="Browse all creative categories instead." backTo="/categories" backLabel="All categories" />;
  const openGigs = gigs.filter((g) => g.status === "open" && g.category === category.slug && g.city === city).length;

  return (
    <main id="main-content">
      <CategoryHero
        category={category}
        title={`${category.label} in ${city}`}
        cityLabel={city}
        openGigs={openGigs}
        breadcrumb={
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem><BreadcrumbLink asChild><Link to="/categories">Categories</Link></BreadcrumbLink></BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem><BreadcrumbLink asChild><Link to={`/categories/${category.slug}`}>{category.label}</Link></BreadcrumbLink></BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem><BreadcrumbPage>{city}</BreadcrumbPage></BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        }
        lead={
          <div className="space-y-3">
            <p className="type-body-lg text-ink-secondary">{entry.blurb}</p>
            <p className="type-body text-ink-secondary">{categoryIntros[category.slug]}</p>
          </div>
        }
      />
      <ArtistResults search={search} category={category} cityLabel={city} />
      <CityLinks category={category} currentCity={city} />
      <PostGigBand category={category} cityLabel={city} />
      <RelatedCategories category={category} />
    </main>
  );
}

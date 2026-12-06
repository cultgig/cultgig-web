import { useState, type FormEvent } from "react";
import { ChatsCircle, CheckCircle, FileText, HandCoins, MagnifyingGlass, MapPin } from "@phosphor-icons/react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ArtistCard } from "@/components/marketplace/ArtistCard";
import { CategoryIcon } from "@/components/marketplace/CategoryIcon";
import { SafeImage } from "@/components/shared/SafeImage";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { Skeleton } from "@/components/ui/skeleton";
import { creativeCategories, indianCities, popularServiceShowcaseSlugs } from "@/data/categories";
import { detailedFaqList } from "@/content/faq";
import { heroImage, pageImages } from "@/content/images";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link, useRouter } from "@/lib/router";
import { heroImageLoading } from "@/lib/viewport";
import { useFeaturedArtists } from "@/features/discovery/useFeaturedArtists";
import { appConfig } from "@/config/env";
import { siteConfig } from "@/config/site";
import { organizationJsonLd } from "@/domain/seo";

const steps = [
  { icon: MagnifyingGlass, title: "Discover or post", body: "Search portfolios by craft, city and budget, or post a gig and let artists come to you." },
  { icon: ChatsCircle, title: "Talk it through", body: "Message in one thread. Share timings, venue details and references without swapping numbers." },
  { icon: HandCoins, title: "Agree a versioned offer", body: "Offers and counter-offers are kept as numbered versions, so both sides know exactly what was agreed." },
  { icon: CheckCircle, title: "Manage the booking", body: "Track every booking from confirmation to completion, then leave a verified review." },
];

const HOME_DESCRIPTION = "Discover independent musicians, mehendi artists, photographers, decorators, dancers and creative professionals across India.";

export function HomePage() {
  usePageMeta("Find the talent behind unforgettable moments", HOME_DESCRIPTION, {
    path: "/",
    jsonLd: organizationJsonLd({
      siteUrl: appConfig.siteUrl,
      name: siteConfig.name,
      description: HOME_DESCRIPTION,
      sameAs: [siteConfig.socialLinks.instagram, siteConfig.socialLinks.linkedin, siteConfig.socialLinks.youtube],
      supportEmail: siteConfig.supportEmail || undefined,
    }),
  });
  const { navigate } = useRouter();
  // Four top-ranked artists, from the server and cached for ten minutes. The page never holds a directory.
  const featuredSearch = useFeaturedArtists();
  const [query, setQuery] = useState("");
  const [city, setCity] = useState("all");

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (query.trim()) params.set("q", query.trim());
    if (city !== "all") params.set("city", city);
    navigate(`/explore${params.toString() ? `?${params}` : ""}`);
  };

  const featured = featuredSearch.items;
  const loading = featuredSearch.loading;
  const showcase = popularServiceShowcaseSlugs.map((slug) => creativeCategories.find((c) => c.slug === slug)).filter((c): c is NonNullable<typeof c> => Boolean(c));

  return (
    <main id="main-content">
      {/* Hero */}
      <section className="border-b border-line bg-surface-low">
        <div className="page-container grid items-center gap-12 py-12 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-16 lg:py-16">
          <div className="space-y-6">
            <h1 className="type-display text-ink-strong">Find the talent behind unforgettable moments</h1>
            <p className="max-w-[34rem] type-body-lg text-ink-secondary">
              Musicians, mehendi artists, photographers, decorators, dancers and hosts across India. Compare real portfolios, agree clear terms and manage bookings in one place.
            </p>
            <form onSubmit={onSearch} role="search" className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-2 shadow-sm sm:flex-row sm:items-center">
              <label htmlFor="hero-search" className="sr-only">
                What are you looking for?
              </label>
              <div className="relative flex-1">
                <MagnifyingGlass size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-secondary" aria-hidden />
                <Input
                  id="hero-search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Sufi band, bridal mehendi, wedding photographer"
                  className="h-12 border-0 pl-10 shadow-none focus-visible:ring-0"
                />
              </div>
              <div className="flex gap-2">
                <Select value={city} onValueChange={setCity}>
                  <SelectTrigger aria-label="City" className="h-12 w-full border-0 bg-surface-low shadow-none sm:w-40">
                    <MapPin size={16} aria-hidden className="text-ink-secondary" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All cities</SelectItem>
                    {indianCities.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button type="submit" size="lg" className="h-12 shrink-0">
                  Search
                </Button>
              </div>
            </form>
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-1 type-caption text-ink-secondary">Popular</span>
              {showcase.slice(0, 4).map((c) => (
                <Link key={c.slug} to={`/categories/${c.slug}`} className="touch:inline-flex touch:min-h-11 touch:items-center rounded-full border border-line bg-surface px-3 py-1.5 type-label-sm text-ink transition-colors hover:border-line-strong hover:bg-surface-container">
                  {c.shortLabel}
                </Link>
              ))}
            </div>
            <p className="pt-2 type-body text-ink-secondary">
              Are you an artist?{" "}
              <Link to="/sign-up?role=artist" className="font-medium text-brand underline decoration-brand/30 underline-offset-4 transition-colors hover:text-brand-hover hover:decoration-brand">
                Join as an artist
              </Link>
              <span className="sr-only"> or </span>
              <Link to="/explore" className="sr-only">
                Find an artist
              </Link>
            </p>
          </div>
          <figure className="relative hidden lg:block">
            <SafeImage src={heroImage.src} alt={heroImage.alt} width={1080} height={1296} {...heroImageLoading()} className="aspect-[5/6] w-full rounded-2xl object-cover" />
            <OfferVersionCard />
          </figure>
        </div>
      </section>

      {/* Categories */}
      <section className="page-container py-16 lg:py-20" aria-labelledby="categories-heading">
        <div className="mb-8 flex items-end justify-between gap-4">
          <div className="space-y-2">
            <h2 id="categories-heading" className="type-h1 text-ink-strong">
              Browse by craft
            </h2>
            <p className="type-body text-ink-secondary">15 creative disciplines, from stage to studio.</p>
          </div>
          <Link to="/categories" className="hidden items-center touch:min-h-11 type-label text-brand underline decoration-brand/30 underline-offset-4 transition-colors hover:text-brand-hover hover:decoration-brand sm:inline">
            All categories
          </Link>
        </div>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {creativeCategories.slice(0, 10).map((c) => (
            <li key={c.slug}>
              <Link to={`/categories/${c.slug}`} className="flex h-full flex-col gap-4 rounded-xl border border-line bg-surface p-4 transition-colors hover:border-line-strong hover:bg-surface-low">
                <CategoryIcon slug={c.slug} size={24} className="text-ink-secondary" />
                <span className="type-label text-ink">{c.label}</span>
              </Link>
            </li>
          ))}
        </ul>
        <Link to="/categories" className="mt-5 inline-flex items-center touch:min-h-11 type-label text-brand underline decoration-brand/30 underline-offset-4 sm:hidden">
          All categories
        </Link>
      </section>

      {/* Popular services */}
      <section className="bg-surface-low py-16 lg:py-20" aria-labelledby="services-heading">
        <div className="page-container">
          <h2 id="services-heading" className="mb-8 type-h1 text-ink-strong">
            Popular creative services
          </h2>
          <ul className="no-scrollbar -mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-4">
            {showcase.slice(0, 8).map((c) => (
              <li key={c.slug} className="w-[240px] shrink-0 snap-start sm:w-auto">
                <Link to={`/categories/${c.slug}`} className="group block h-full overflow-hidden rounded-xl border border-line bg-surface transition-colors hover:border-line-strong">
                  <SafeImage src={c.imageUrl} alt={c.imageAlt} width={320} height={240} className="aspect-[4/3] w-full object-cover transition-transform duration-enter group-hover:scale-[1.02]" />
                  <div className="p-4">
                    <p className="type-h4 text-ink">{c.label}</p>
                    <p className="mt-1 line-clamp-2 type-body-sm text-ink-secondary">{c.description}</p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Featured artists */}
      <section className="page-container py-16 lg:py-20" aria-labelledby="featured-heading">
        <div className="mb-8 flex items-end justify-between gap-4">
          <div className="space-y-2">
            <h2 id="featured-heading" className="type-h1 text-ink-strong">
              Featured artists
            </h2>
            <p className="type-body text-ink-secondary">Complete profiles with services, portfolios and availability.</p>
          </div>
          <Link to="/explore" className="hidden items-center touch:min-h-11 type-label text-brand underline decoration-brand/30 underline-offset-4 transition-colors hover:text-brand-hover hover:decoration-brand sm:inline">
            Explore all artists
          </Link>
        </div>
        {featuredSearch.error ? (
          <ErrorState title="We couldn't load featured artists" description={featuredSearch.error} onRetry={featuredSearch.retry} />
        ) : loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-80 rounded-xl" />
            ))}
          </div>
        ) : featured.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {featured.map((a) => (
              <ArtistCard key={a.id} artist={a} />
            ))}
          </div>
        ) : (
          <EmptyState title="Artist profiles are on their way" description="We're onboarding our first artists. Join as an artist to be among the first profiles clients see." action={{ label: "Join as an artist", to: "/sign-up?role=artist" }} />
        )}
      </section>

      {/* How it works */}
      <section className="border-y border-line bg-surface-low py-16 lg:py-20" aria-labelledby="how-heading">
        <div className="page-container">
          <h2 id="how-heading" className="type-h1 text-ink-strong">
            How Cultgig works
          </h2>
          <p className="mb-8 mt-2 type-body text-ink-secondary">From first message to completed booking, without forwarded numbers or lost terms.</p>
          <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map((s, i) => (
              <li key={s.title} className="flex flex-col rounded-xl border border-line bg-surface p-6">
                <div className="mb-6 flex items-center justify-between">
                  <s.icon size={24} className="text-ink-secondary" aria-hidden />
                  <span className="figure type-label-sm text-ink-secondary" aria-hidden>
                    {i + 1} of {steps.length}
                  </span>
                </div>
                <h3 className="type-h3 text-ink-strong">{s.title}</h3>
                <p className="mt-2 type-body-sm text-ink-secondary">{s.body}</p>
                {s.icon === HandCoins && (
                  <div className="mt-auto flex items-center gap-1.5 pt-5" aria-label="Versions 1 to 3, version 3 current">
                    {[1, 2, 3].map((v) => (
                      <VersionTag key={v} version={v} current={v === 3} />
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Two audiences */}
      <section className="page-container grid gap-6 py-16 lg:grid-cols-2 lg:py-20">
        <article className="flex flex-col gap-5 rounded-2xl border border-line bg-surface p-6 sm:p-8">
          <h2 className="type-h2 text-ink-strong">For clients, venues and event planners</h2>
          <ul className="space-y-3 type-body text-ink-secondary">
            {["Compare portfolios, prices and availability side by side", "Post a gig once and receive structured applications", "Keep every offer and counter-offer on record", "Shortlist, message and book in one workspace"].map((t) => (
              <li key={t} className="flex gap-2">
                <CheckCircle size={18} className="mt-0.5 shrink-0 text-brand" aria-hidden /> <span>{t}</span>
              </li>
            ))}
          </ul>
          <div className="mt-auto flex flex-wrap gap-3 pt-2">
            <Button asChild>
              <Link to="/client/gigs/new">Post a gig</Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/for-businesses">For businesses</Link>
            </Button>
          </div>
        </article>
        <article className="flex flex-col gap-5 rounded-2xl border border-line-subtle bg-brand-light-subtle p-6 sm:p-8">
          <h2 className="type-h2 text-ink-strong">For artists and creative teams</h2>
          <ul className="space-y-3 type-body text-ink-secondary">
            {["A professional profile with services, packages and media", "Gigs matched to your craft and city", "Quote your way: fixed, range or quotation-based", "Track proposals, bookings and earnings"].map((t) => (
              <li key={t} className="flex gap-2">
                <CheckCircle size={18} className="mt-0.5 shrink-0 text-brand" aria-hidden /> <span>{t}</span>
              </li>
            ))}
          </ul>
          <div className="mt-auto flex flex-wrap gap-3 pt-2">
            <Button asChild>
              <Link to="/sign-up?role=artist">Join as an artist</Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/for-artists">Learn more</Link>
            </Button>
          </div>
        </article>
      </section>

      {/* Business banner */}
      <section className="page-container pb-16 lg:pb-20">
        <div className="grid items-center gap-8 overflow-hidden rounded-2xl bg-ink-strong text-ink-inverse lg:grid-cols-2">
          <div className="space-y-5 p-8 lg:p-12">
            <h2 className="type-h1">Programming a venue or planning a launch?</h2>
            <p className="type-body-lg text-ink-inverse/80">
              Restaurants, hotels, studios and brands use Cultgig to book recurring live music, décor and hosts, with clear scope, dates and cancellation terms for every booking.
            </p>
            <div className="flex flex-wrap gap-3">
              <Button asChild size="lg" className="bg-brand-light text-ink hover:bg-brand-light-hover">
                <Link to="/for-businesses">See how businesses hire</Link>
              </Button>
            </div>
          </div>
          <SafeImage src={pageImages.forBusinessesHero.src} alt={pageImages.forBusinessesHero.alt} width={640} height={480} className="hidden h-full min-h-[320px] w-full object-cover lg:block" />
        </div>
      </section>

      {/* Trust */}
      <section className="border-t border-line bg-surface-low py-16 lg:py-20">
        <div className="page-container grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] lg:gap-16">
          <div className="space-y-4">
            <h2 className="type-h1 text-ink-strong">Questions, answered</h2>
            <p className="type-body text-ink-secondary">
              Straight answers about hiring, negotiation and payments. Read the <Link to="/safety" className="text-brand underline underline-offset-4 hover:text-brand-hover">trust & safety</Link> page for how we handle reports and disputes.
            </p>
            <Button asChild variant="outline">
              <Link to="/faq">
                <FileText aria-hidden /> All FAQs
              </Link>
            </Button>
          </div>
          <Accordion type="single" collapsible className="rounded-xl border border-line bg-surface px-5 sm:px-6 [&>*:last-child]:border-b-0">
            {detailedFaqList.slice(0, 5).map((f) => (
              <AccordionItem key={f.question} value={f.question}>
                <AccordionTrigger className="text-left type-h4 text-ink">{f.question}</AccordionTrigger>
                <AccordionContent className="type-body text-ink-secondary">{f.answer}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>
    </main>
  );
}

/** The signature: an offer version number, as it appears in negotiation threads. */
function VersionTag({ version, current }: { version: number; current?: boolean }) {
  return (
    <span
      className={
        current
          ? "figure rounded-md bg-brand px-1.5 py-0.5 type-label-sm text-ink-inverse"
          : "figure rounded-md border border-line px-1.5 py-0.5 type-label-sm text-ink-secondary line-through decoration-ink-muted"
      }
    >
      v{version}
    </span>
  );
}

/** Hero moment: a sample versioned offer, drawn from the demo negotiation (Rhea and Zoe). */
function OfferVersionCard() {
  return (
    <figcaption className="absolute -left-10 bottom-10 w-[300px] rounded-xl border border-line bg-surface p-5 shadow-lg">
      <div className="flex items-center justify-between gap-3">
        <VersionTag version={3} current />
        <span className="type-caption text-ink-secondary">Sample offer</span>
      </div>
      <p className="mt-3 type-h4 text-ink-strong">Saturday sunset acoustic set</p>
      <p className="type-body-sm text-ink-secondary">Rhea Kapoor, acoustic vocalist</p>
      <p className="figure mt-4 font-display text-figure font-semibold text-ink-strong">₹23,500</p>
      <div className="mt-4 flex items-center gap-2 border-t border-line pt-3 type-caption text-ink-secondary">
        <span className="figure line-through decoration-ink-muted">v1 ₹25,000</span>
        <span className="figure line-through decoration-ink-muted">v2 ₹22,000</span>
      </div>
    </figcaption>
  );
}

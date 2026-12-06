import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Faders, MagnifyingGlass, X } from "@phosphor-icons/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ArtistGrid } from "@/components/marketplace/VirtualArtistGrid";
import { DatePicker } from "@/components/shared/primitives";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { Skeleton } from "@/components/ui/skeleton";
import { toUserMessage } from "@/domain/errors";
import { useSearchArtists } from "@/services/queries";
import { useMarketplace } from "@/state/MarketplaceContext";
import { categoryLabel, creativeCategories, indianCities } from "@/data/categories";
import {
  activeSearchFilterCount,
  defaultSearchFilters,
  EVENT_TYPE_OPTIONS,
  PRICE_BANDS,
  searchFiltersFromQuery,
  searchFiltersToQuery,
  toSearchInput,
  type SearchFilters,
} from "@/features/discovery/searchFilters";
import { ARTIST_SEARCH_COUNT_CAP, type ArtistCardDto, type ArtistSearchMinRating, type ArtistSearchSort } from "@/domain/artistSearch";
import { useOnline } from "@/hooks/useOnline";
import { prefillCategory, useClientPrefill } from "@/features/onboarding/clientPrefill";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link, useRouter } from "@/lib/router";
import { cn } from "@/lib/utils";
import { formatDate, todayDateOnly } from "@/utils/format";

const ANY = "any";

function FilterSelect({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="type-label text-ink">
        {label}
      </Label>
      <Select value={value || ANY} onValueChange={(v) => onChange(v === ANY ? "" : v)}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function FilterFields({ f, set, cities }: { f: SearchFilters; set: (patch: Partial<SearchFilters>) => void; cities: readonly string[] }) {
  return (
    <div className="space-y-4">
      <FilterSelect id="f-city" label="City" value={f.city} onChange={(v) => set({ city: v })} options={[{ value: ANY, label: "Anywhere in India" }, ...cities.map((c) => ({ value: c, label: c }))]} />
      <FilterSelect id="f-price" label="Starting price" value={f.price} onChange={(v) => set({ price: v as SearchFilters["price"] })} options={[{ value: ANY, label: "Any budget" }, ...PRICE_BANDS.map((band) => ({ value: band.value, label: band.label }))]} />
      <div className="space-y-1.5">
        <Label htmlFor="f-date" className="type-label text-ink">
          Available on
        </Label>
        <div className="flex gap-2">
          <DatePicker id="f-date" value={f.availableOn} onChange={(v) => set({ availableOn: v })} minDate={todayDateOnly()} placeholder="Any date" />
          {f.availableOn && (
            <Button variant="ghost" size="icon" onClick={() => set({ availableOn: "" })} aria-label="Clear date">
              <X aria-hidden />
            </Button>
          )}
        </div>
      </div>
      <FilterSelect id="f-event" label="Event type" value={f.eventType} onChange={(v) => set({ eventType: v })} options={[{ value: ANY, label: "Any event" }, ...EVENT_TYPE_OPTIONS]} />
      <FilterSelect id="f-rating" label="Minimum rating" value={f.minRating ? String(f.minRating) : ""} onChange={(v) => set({ minRating: (v ? Number(v) : 0) as ArtistSearchMinRating })} options={[{ value: ANY, label: "Any rating" }, { value: "3", label: "3.0 and above" }, { value: "4", label: "4.0 and above" }, { value: "4.5", label: "4.5 and above" }]} />
    </div>
  );
}

/** One tap per category. The address bar holds the choice, so it can be shared. */
function CategoryChips({ value, onChange }: { value: SearchFilters["category"]; onChange: (slug: SearchFilters["category"]) => void }) {
  const chip = "shrink-0 touch:min-h-11 rounded-full border px-3.5 py-1.5 type-label-sm transition-colors";
  return (
    <div role="group" aria-label="Category" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
      <button type="button" aria-pressed={value === ""} onClick={() => onChange("")} className={cn(chip, value === "" ? "border-line-selected bg-brand-subtle text-brand" : "border-line text-ink-secondary hover:bg-surface-low")}>
        All
      </button>
      {creativeCategories.map((category) => (
        <button key={category.slug} type="button" aria-pressed={value === category.slug} onClick={() => onChange(value === category.slug ? "" : category.slug)} className={cn(chip, value === category.slug ? "border-line-selected bg-brand-subtle text-brand" : "border-line text-ink-secondary hover:bg-surface-low")}>
          {category.shortLabel}
        </button>
      ))}
    </div>
  );
}

function Chip({ children, onRemove }: { children: ReactNode; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-brand-subtle py-1 pl-3 pr-1.5 type-label-sm text-brand">
      {children}
      <button type="button" onClick={onRemove} className="relative rounded-full p-0.5 hover:bg-surface after:absolute after:-inset-3.5" aria-label={`Remove filter ${String(children)}`}>
        <X size={12} weight="bold" aria-hidden />
      </button>
    </span>
  );
}

const SORT_LABELS: Record<ArtistSearchSort, string> = {
  best: "Best match",
  rating: "Highest rated",
  price_low: "Price low to high",
  price_high: "Price high to low",
  newest: "Newest",
};

let prefilledExplore = false;
/** Test hook: lets each test start as a fresh session. */
export function resetExplorePrefillForTests() {
  prefilledExplore = false;
}

export const SEARCH_DEBOUNCE_MS = 350;
export const SEARCH_MIN_CHARS = 2;

/** The same artist never appears twice, even if a page boundary shifts between requests. */
function uniqueItems(pages: { items: ArtistCardDto[] }[]): ArtistCardDto[] {
  const seen = new Set<string>();
  return pages.flatMap((page) => page.items).filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}

export function ExplorePage() {
  usePageMeta("Explore artists & creative services", "Search and filter creative talent by category, city, price and availability across India.");
  const { query, navigate, pathname } = useRouter();
  const { viewer, gigs } = useMarketplace();
  const online = useOnline();
  // The address bar is the only source of truth. Everything below reads from it and writes to it.
  const filters = useMemo(() => searchFiltersFromQuery(query), [query]);
  const [text, setText] = useState(filters.q);
  const [sheetOpen, setSheetOpen] = useState(false);
  const prefill = useClientPrefill();
  const search = useSearchArtists(useMemo(() => toSearchInput(filters), [filters]));
  const items = useMemo(() => uniqueItems(search.data?.pages ?? []), [search.data]);

  // Home city first, then the bundled list.
  const homeCity = prefill?.city || (viewer?.activeRole === "client" ? viewer.city : "") || "";
  const cities = useMemo(() => [...new Set([homeCity, filters.city, ...indianCities].filter(Boolean))], [homeCity, filters.city]);

  const go = (patch: Partial<SearchFilters>, replace = false) => navigate(`${pathname}${searchFiltersToQuery({ ...filters, ...patch })}`, { replace });
  const set = (patch: Partial<SearchFilters>) => go(patch);
  // A pending typed search must apply to the filters as they are when it fires, not when it was scheduled.
  const goLatest = useRef(go);
  goLatest.current = go;

  // Typing waits 350ms and needs 2 characters. Typed searches replace the current history entry,
  // so Back returns to the last deliberate choice instead of stepping through keystrokes.
  const pushedQuery = useRef(filters.q);
  useEffect(() => {
    if (filters.q !== pushedQuery.current) {
      pushedQuery.current = filters.q;
      setText(filters.q);
    }
  }, [filters.q]);
  useEffect(() => {
    const typed = text.trim();
    if (typed === filters.q || (typed.length > 0 && typed.length < SEARCH_MIN_CHARS)) return;
    const timer = setTimeout(() => {
      pushedQuery.current = typed;
      goLatest.current({ q: typed }, true);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, filters.q]);

  // A client who finished onboarding lands on their own city and categories. Applied once per
  // session and only to an empty address, so "Clear all" and shared links keep working.
  useEffect(() => {
    if (!prefill || prefilledExplore || query.toString()) return;
    prefilledExplore = true;
    const category = prefillCategory(prefill);
    if (!category && !prefill.city) return;
    go({ city: prefill.city, category }, true);
  }, [prefill]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearAll = () => {
    setText("");
    pushedQuery.current = "";
    navigate(pathname);
  };
  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    const typed = text.trim();
    if (typed.length === 0 || typed.length >= SEARCH_MIN_CHARS) {
      pushedQuery.current = typed;
      go({ q: typed });
    }
  };

  const count = activeSearchFilterCount(filters);
  const total = search.data?.pages[0]?.approximateCount ?? null;
  const totalLabel = total === null ? "" : total >= ARTIST_SEARCH_COUNT_CAP ? `${ARTIST_SEARCH_COUNT_CAP}+` : String(total);
  const noun = total === 1 ? "artist" : "artists";
  const filtered = count > 0 || Boolean(filters.q);
  const errorMessage = search.error ? toUserMessage(search.error, "We couldn't load artists. Check your connection and try again.") : "";
  const showPostCta = !viewer || (viewer.activeRole === "client" && !gigs.some((gig) => gig.clientId === viewer.id));
  const announcement = search.isPending ? "Loading artists" : search.isError && !items.length ? "" : `${totalLabel || items.length} ${noun} found${filters.q ? ` for ${filters.q}` : ""}`;

  return (
    <main id="main-content" className={cn("page-container space-y-6 py-8 lg:py-10", showPostCta && "pb-28 lg:pb-10")}>
      <div className="space-y-2">
        <h1 className="type-h1 text-ink-strong">Explore artists</h1>
        <p className="type-body text-ink-secondary">Search by name, craft, service or city. Every result has a portfolio and clear pricing or quotation terms.</p>
      </div>

      {!online && (
        <NoticeBanner tone="warning" title="You're offline">
          {items.length ? "Showing the artists we loaded earlier. New searches will work when you're back online." : "Searching needs a connection. We'll try again when you're back online."}
        </NoticeBanner>
      )}

      <form onSubmit={onSearch} role="search" aria-label="Search and filter artists" className="space-y-4">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <MagnifyingGlass size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-secondary" aria-hidden />
            <Input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Artist name, tagline or style" aria-label="Search artists" maxLength={80} className="h-11 pl-10" />
          </div>
          <Button type="submit" className="h-11">
            Search
          </Button>
          <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
            <SheetTrigger asChild>
              <Button type="button" variant="outline" className="h-11 lg:hidden" aria-label={`Filters${count ? `, ${count} active` : ""}`}>
                <Faders aria-hidden />
                <span className="hidden sm:inline">Filters</span>
                {count > 0 && <Badge className="ml-1 h-5 px-1.5">{count}</Badge>}
              </Button>
            </SheetTrigger>
            <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto rounded-t-2xl">
              <SheetHeader>
                <SheetTitle className="text-left">Filters</SheetTitle>
              </SheetHeader>
              <div className="py-4">
                <FilterFields f={filters} set={set} cities={cities} />
              </div>
              <SheetFooter className="sticky bottom-0 flex-row gap-2 bg-surface pt-2">
                <Button type="button" variant="outline" className="flex-1" onClick={clearAll}>
                  Clear all
                </Button>
                <Button type="button" className="flex-1" onClick={() => setSheetOpen(false)}>
                  {total === null ? "Show artists" : `Show ${totalLabel} ${noun}`}
                </Button>
              </SheetFooter>
            </SheetContent>
          </Sheet>
        </div>
        <CategoryChips value={filters.category} onChange={(category) => set({ category })} />
      </form>

      <div className="flex gap-8">
        <aside className="hidden w-64 shrink-0 lg:block" aria-label="Filters">
          <div className="sticky top-[calc(var(--header-height)+16px)] space-y-4 rounded-xl border border-line bg-surface p-5">
            <div className="flex items-center justify-between">
              <h2 className="type-h4 text-ink">Filters</h2>
              {count > 0 && (
                <button type="button" onClick={clearAll} className="type-label-sm text-brand hover:text-brand-hover">
                  Clear all
                </button>
              )}
            </div>
            <FilterFields f={filters} set={set} cities={cities} />
          </div>
        </aside>

        <section className="min-w-0 flex-1 space-y-4" aria-label="Results">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="type-body-sm text-ink-secondary" role="status" aria-live="polite">
              {announcement}
            </p>
            <div className="flex items-center gap-2">
              <Label htmlFor="sort" className="type-body-sm text-ink-secondary">
                Sort by
              </Label>
              <Select value={filters.sort} onValueChange={(v) => set({ sort: v as ArtistSearchSort })}>
                <SelectTrigger id="sort" className="h-9 w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(SORT_LABELS) as ArtistSearchSort[]).map((value) => (
                    <SelectItem key={value} value={value}>{SORT_LABELS[value]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {count > 0 && (
            <div className="flex flex-wrap gap-2">
              {filters.city && <Chip onRemove={() => set({ city: "" })}>{filters.city}</Chip>}
              {filters.price && <Chip onRemove={() => set({ price: "" })}>{PRICE_BANDS.find((band) => band.value === filters.price)?.label}</Chip>}
              {filters.availableOn && <Chip onRemove={() => set({ availableOn: "" })}>Free on {formatDate(filters.availableOn)}</Chip>}
              {filters.eventType && <Chip onRemove={() => set({ eventType: "" })}>{EVENT_TYPE_OPTIONS.find((item) => item.value === filters.eventType)?.label ?? filters.eventType}</Chip>}
              {filters.minRating > 0 && <Chip onRemove={() => set({ minRating: defaultSearchFilters.minRating })}>{filters.minRating}+ rating</Chip>}
            </div>
          )}

          {search.isError && items.length === 0 ? (
            <ErrorState title="We couldn't load artists" description={errorMessage} onRetry={() => void search.refetch()} />
          ) : search.isPending ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true" data-testid="results-skeleton">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-80 rounded-xl" />
              ))}
            </div>
          ) : items.length ? (
            <>
              <ArtistGrid items={items} />
              {search.isFetchNextPageError && <ErrorState title="We couldn't load more artists" description={errorMessage} onRetry={() => void search.fetchNextPage()} />}
              {search.hasNextPage && !search.isFetchNextPageError && (
                <div className="flex justify-center">
                  <Button variant="outline" onClick={() => void search.fetchNextPage()} disabled={search.isFetchingNextPage || !online}>
                    {search.isFetchingNextPage ? "Loading…" : "Show more artists"}
                  </Button>
                </div>
              )}
            </>
          ) : !filtered ? (
            <EmptyState title="No artist profiles yet" description="Artists are still joining. Post a gig and artists will apply to you as they come on board." action={{ label: "Post a gig", to: "/client/gigs/new" }} />
          ) : (
            <EmptyState
              title="No artists match these filters"
              description="Try removing a filter or searching for a broader term. You can also post a gig and let artists come to you."
              action={{ label: "Clear all filters", onClick: clearAll }}
              secondaryAction={{ label: "Post a gig instead", to: "/client/gigs/new" }}
            />
          )}

          {!search.isPending && items.length > 0 && (
            <div className="rounded-xl border border-line bg-surface-low p-5 text-center">
              <p className="type-body text-ink">Not finding the right fit?</p>
              <p className="type-body-sm text-ink-secondary">
                <Link to="/client/gigs/new" className="font-semibold text-brand hover:text-brand-hover">
                  Post a gig
                </Link>{" "}
                with your date, city and budget, and artists will apply with quotes.
              </p>
            </div>
          )}
        </section>
      </div>

      {showPostCta && (
        <div className="pb-safe fixed inset-x-0 bottom-0 z-header border-t border-line bg-surface/95 px-4 py-3 backdrop-blur lg:hidden">
          <Button asChild className="w-full">
            <Link to="/client/gigs/new">Post a gig</Link>
          </Button>
        </div>
      )}
    </main>
  );
}

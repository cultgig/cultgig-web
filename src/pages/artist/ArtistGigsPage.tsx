import { useEffect, useMemo, useRef, useState } from "react";
import { Heart, MagnifyingGlass, X } from "@phosphor-icons/react";
import { GigCard } from "@/components/marketplace/GigCard";
import { ApplicationStatusBadge } from "@/components/shared/StatusBadge";
import { DatePicker, PageHeader } from "@/components/shared/primitives";
import { EmptyState } from "@/components/shared/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { categoryLabel, creativeCategories, indianCities } from "@/data/categories";
import type { ArtistGig, GigSort, OpenGigFilters, OpenGigPage } from "@/services/backend/types";
import { usePageMeta } from "@/hooks/usePageMeta";
import { useMarketplace } from "@/state/MarketplaceContext";

const ANY = "any";
const EMPTY_PAGE: OpenGigPage = { items: [], nextCursor: null };

export default function ArtistGigsPage() {
  usePageMeta("Discover gigs");
  const { applications, viewer, backend, run, pendingWrites } = useMarketplace();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [city, setCity] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [minimumBudget, setMinimumBudget] = useState("");
  const [sort, setSort] = useState<GigSort>("best_match");
  const [includeApplied, setIncludeApplied] = useState(false);
  const [savedOnly, setSavedOnly] = useState(false);
  const [page, setPage] = useState<OpenGigPage>(EMPTY_PAGE);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadId, setReloadId] = useState(0);
  const activeFilterKey = useRef("");

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(q.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [q]);

  const filters = useMemo<OpenGigFilters>(() => ({
    ...(search ? { q: search } : {}),
    ...(category ? { category: category as OpenGigFilters["category"] } : {}),
    ...(city ? { city } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(minimumBudget ? { minimumBudgetPaise: Math.round(Number(minimumBudget) * 100) } : {}),
    sort,
    includeApplied,
  }), [search, category, city, from, to, minimumBudget, sort, includeApplied]);
  const filterKey = JSON.stringify(filters);

  useEffect(() => {
    let active = true;
    activeFilterKey.current = filterKey;
    setLoading(true);
    setError(null);
    setPage(EMPTY_PAGE);
    const load = async () => {
      try {
        if (savedOnly) {
          const saved = await backend.market.listSavedGigs();
          if (!active) return;
          const items = saved.filter((gig) => (
            (!filters.q || `${gig.title} ${gig.description}`.toLowerCase().includes(filters.q.toLowerCase()))
            && (!filters.category || gig.category === filters.category)
            && (!filters.city || gig.city === filters.city)
            && (!filters.from || gig.eventDate >= filters.from)
            && (!filters.to || gig.eventDate <= filters.to)
            && (filters.minimumBudgetPaise === undefined || (gig.budgetMaxInr ?? 0) * 100 >= filters.minimumBudgetPaise)
            && (filters.includeApplied || !gig.applied)
          ));
          setPage({ items, nextCursor: null });
          return;
        }
        const result = await backend.market.listOpenGigs(filters);
        if (!active) return;
        setPage(result);
      } catch {
        if (active) setError("We couldn't load gigs. Check your connection and try again.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [backend, filters, filterKey, savedOnly, reloadId]);

  const appByGig = useMemo(
    () => new Map(applications.filter((application) => application.artistUserId === viewer?.id).map((application) => [application.gigId, application])),
    [applications, viewer],
  );
  const shown = page.items;

  const clear = () => {
    setQ("");
    setCategory("");
    setCity("");
    setFrom("");
    setTo("");
    setMinimumBudget("");
    setIncludeApplied(false);
    setSavedOnly(false);
  };

  const loadMore = async () => {
    if (!page.nextCursor || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    const requestedFilterKey = filterKey;
    try {
      const next = await backend.market.listOpenGigs({ ...filters, cursor: page.nextCursor });
      if (activeFilterKey.current === requestedFilterKey) {
        setPage((current) => ({ ...next, items: [...current.items, ...next.items] }));
      }
    } catch {
      if (activeFilterKey.current === requestedFilterKey) setError("We couldn't load more gigs. Please try again.");
    } finally {
      setLoadingMore(false);
    }
  };

  const toggleSaved = async (gig: ArtistGig) => {
    const result = await run(async (client) => {
      if (gig.saved) await client.market.unsaveGig(gig.id);
      else await client.market.saveOpenGig(gig.id);
      return true;
    }, { silent: false });
    if (!result) return;
    setPage((current) => ({
      ...current,
      items: current.items.flatMap((item) => {
        if (item.id !== gig.id) return [item];
        if (savedOnly && gig.saved) return [];
        return [{ ...item, saved: !gig.saved }];
      }),
    }));
  };

  const sel = (id: string, label: string, value: string, onChange: (value: string) => void, options: { value: string; label: string }[]) => (
    <div className="space-y-1">
      <Label htmlFor={id} className="type-caption text-ink-secondary">{label}</Label>
      <Select value={value || ANY} onValueChange={(next) => onChange(next === ANY ? "" : next)}>
        <SelectTrigger id={id} className="h-10"><SelectValue /></SelectTrigger>
        <SelectContent>{options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Discover gigs" description="Find open briefs that fit your work, location and availability." />
      <div className="space-y-4 rounded-xl border border-line bg-surface p-4">
        <div className="relative">
          <MagnifyingGlass size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-secondary" aria-hidden />
          <Input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search gig titles" aria-label="Search gigs" className="pl-9" />
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {sel("g-cat", "Category", category, setCategory, [{ value: ANY, label: "My categories" }, ...creativeCategories.map((item) => ({ value: item.slug, label: item.shortLabel }))])}
          {sel("g-city", "City", city, setCity, [{ value: ANY, label: "Any city" }, ...indianCities.map((item) => ({ value: item, label: item }))])}
          {sel("g-budget", "Minimum budget", minimumBudget, setMinimumBudget, [{ value: ANY, label: "Any budget" }, ...[10000, 20000, 35000, 50000].map((amount) => ({ value: String(amount), label: `₹${amount.toLocaleString("en-IN")}` }))])}
          {sel("g-sort", "Sort", sort, (value) => setSort(value as GigSort), [
            { value: "best_match", label: "Best match" },
            { value: "newest", label: "Newest" },
            { value: "closing_soon", label: "Closing soon" },
            { value: "highest_budget", label: "Highest budget" },
          ])}
          <div className="space-y-1">
            <Label htmlFor="g-from" className="type-caption text-ink-secondary">Event date from</Label>
            <DatePicker id="g-from" value={from} placeholder="Any date" onChange={(next) => { setFrom(next); if (to && to < next) setTo(""); }} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="g-to" className="type-caption text-ink-secondary">Event date to</Label>
            <DatePicker id="g-to" value={to} placeholder="Any date" minDate={from || undefined} onChange={setTo} />
          </div>
        </div>
        {(search || category || city || from || to || minimumBudget || savedOnly) && (
          <div className="flex flex-wrap gap-2" aria-label="Active filters">
            {search && <button className="rounded-full border border-line px-3 py-1.5 type-caption text-ink" onClick={() => setQ("")}>Search: {search} <X size={12} className="inline" aria-hidden /></button>}
            {category && <button className="rounded-full border border-line px-3 py-1.5 type-caption text-ink" onClick={() => setCategory("")}>{categoryLabel(category)} <X size={12} className="inline" aria-hidden /></button>}
            {city && <button className="rounded-full border border-line px-3 py-1.5 type-caption text-ink" onClick={() => setCity("")}>{city} <X size={12} className="inline" aria-hidden /></button>}
            {(from || to) && <button className="rounded-full border border-line px-3 py-1.5 type-caption text-ink" onClick={() => { setFrom(""); setTo(""); }}>Dates <X size={12} className="inline" aria-hidden /></button>}
            {minimumBudget && <button className="rounded-full border border-line px-3 py-1.5 type-caption text-ink" onClick={() => setMinimumBudget("")}>From ₹{Number(minimumBudget).toLocaleString("en-IN")} <X size={12} className="inline" aria-hidden /></button>}
            {savedOnly && <button className="rounded-full border border-line px-3 py-1.5 type-caption text-ink" onClick={() => setSavedOnly(false)}>Saved <X size={12} className="inline" aria-hidden /></button>}
          </div>
        )}
        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <label className="flex min-h-11 items-center gap-2 type-body-sm text-ink">
            <Switch checked={includeApplied} onCheckedChange={setIncludeApplied} /> Include gigs I applied to
          </label>
          <label className="flex min-h-11 items-center gap-2 type-body-sm text-ink">
            <Switch checked={savedOnly} onCheckedChange={setSavedOnly} /> Saved gigs only
          </label>
        </div>
      </div>

      {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-status-error-border bg-status-error-soft p-4 type-body-sm text-ink">
        <span>{error}</span>
        <Button variant="outline" onClick={() => setReloadId((value) => value + 1)}>Try again</Button>
      </div>}
      <p className="type-body-sm text-ink-secondary" aria-live="polite">
        {loading ? "Loading gigs…" : `${shown.length} ${shown.length === 1 ? "gig" : "gigs"} shown`}
      </p>

      {loading ? (
        <div className="grid gap-4 xl:grid-cols-2" role="status" aria-busy="true" aria-label="Loading gigs">
          {Array.from({ length: 4 }, (_, index) => <div key={index} className="h-56 animate-pulse rounded-xl bg-surface-low" />)}
        </div>
      ) : shown.length ? (
        <>
          <div className="grid gap-4 xl:grid-cols-2">
            {shown.map((gig) => {
              const application = appByGig.get(gig.id);
              return (
                <GigCard
                  key={gig.id}
                  gig={gig}
                  to={`/artist/gigs/${gig.id}`}
                  footer={
                    <div className="space-y-3">
                      {gig.matchReasons.length > 0 && <div className="flex flex-wrap gap-2" aria-label="Why this matches">
                        {gig.matchReasons.map((reason) => <span key={reason} className="rounded-full bg-surface-low px-2.5 py-1 type-caption text-ink-secondary">{reason}</span>)}
                      </div>}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {application
                          ? <span className="flex items-center gap-2 type-body-sm text-ink-secondary">You applied <ApplicationStatusBadge status={application.status} /></span>
                          : <span className="type-caption text-ink-secondary">{categoryLabel(gig.category)}</span>}
                        <Button variant="outline" size="sm" disabled={pendingWrites > 0} aria-pressed={gig.saved} onClick={() => void toggleSaved(gig)}>
                          <Heart weight={gig.saved ? "fill" : "regular"} aria-hidden />
                          {gig.saved ? "Saved" : "Save gig"}
                        </Button>
                      </div>
                    </div>
                  }
                />
              );
            })}
          </div>
          {page.nextCursor && !savedOnly && <div className="flex justify-center">
            <Button variant="outline" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? "Loading…" : "Load more gigs"}
            </Button>
          </div>}
        </>
      ) : (
        <EmptyState
          title="No gigs match yet — widen your city or categories"
          description="Try removing a filter to see more open opportunities."
          action={{ label: "Reset filters", onClick: clear }}
        />
      )}
    </div>
  );
}

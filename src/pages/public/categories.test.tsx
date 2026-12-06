import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { resolveRoute } from "@/app/routes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { categoryIntros } from "@/content/categoryIntros";
import type { ArtistCardDto, SearchArtistsInput, SearchArtistsResult } from "@/domain/artistSearch";
import { FEATURED_ARTISTS_STALE_MS, useFeaturedArtists } from "@/features/discovery/useFeaturedArtists";
import { createQueryClient } from "@/lib/queryClient";
import { RouterProvider, useRouter } from "@/lib/router";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";

function Routes() {
  const { pathname } = useRouter();
  return <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>;
}

function card(n: number, extra: Partial<ArtistCardDto> = {}): ArtistCardDto {
  return {
    id: `artist-${n}`, slug: `artist-${n}`, displayName: `Artist ${n}`, city: "Jaipur", primaryCategory: "mehendi-artists",
    specialtyChips: ["Wedding"], coverPublicId: "", avatarPublicId: "", fromPricePaise: 500_000, ratingAvg: 4.5, ratingCount: 12,
    responseLabel: "Replies in a day", ...extra,
  };
}
const page = (items: ArtistCardDto[], nextCursor: string | null = null, approximateCount = items.length): SearchArtistsResult =>
  ({ items, nextCursor, totalIsApproximate: true, approximateCount });

type Search = (input: SearchArtistsInput) => Promise<SearchArtistsResult>;

async function open(path: string, search: Search = async () => page([card(1), card(2)])) {
  window.history.pushState(null, "", path);
  const backend = createDemoBackend({ store: createMemoryStore() });
  const spy = vi.spyOn(backend.market, "searchArtists").mockImplementation(search);
  vi.spyOn(backend.market, "getSearchFacets").mockResolvedValue({
    categories: [], cities: [{ city: "Jaipur", count: 4 }, { city: "Pune", count: 2 }, { city: "Kochi", count: 0 }], priceRange: null,
  });
  render(
    <RouterProvider>
      <MarketplaceProvider backend={backend}>
        <QueryClientProvider client={createQueryClient()}>
          <TooltipProvider><Routes /></TooltipProvider>
        </QueryClientProvider>
      </MarketplaceProvider>
    </RouterProvider>,
  );
  return { spy };
}

const schemas = () => Array.from(document.head.querySelectorAll('script[data-cultgig-schema]')).map((node) => JSON.parse(node.textContent ?? ""));
const robots = () => document.head.querySelector<HTMLMetaElement>('meta[name="robots"]')?.content;

beforeEach(() => {
  window.scrollTo = () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  document.head.innerHTML = "";
  vi.restoreAllMocks();
});

describe("category page", () => {
  it("searches with the category applied and shows the written intro, artists, cities and a Post a gig call to action", async () => {
    const { spy } = await open("/categories/mehendi-artists");
    expect(await screen.findByRole("heading", { level: 1, name: "Mehendi artists" })).toBeInTheDocument();
    expect(screen.getByText(categoryIntros["mehendi-artists"])).toBeInTheDocument();
    await screen.findByText("Artist 1");
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ category: "mehendi-artists", sort: "best", limit: 12 }));

    const gigLinks = screen.getAllByRole("link", { name: "Post a gig" });
    expect(gigLinks.length).toBeGreaterThanOrEqual(2);
    for (const link of gigLinks) expect(link).toHaveAttribute("href", "/client/gigs/new?category=mehendi-artists");

    // Curated city page first, then cities that really have artists. A zero-artist city is not offered.
    const cities = await screen.findByRole("heading", { name: "Popular cities" });
    const list = cities.parentElement!;
    expect(list.querySelector('a[href="/categories/mehendi-artists/jaipur"]')).not.toBeNull();
    expect(list.querySelector('a[href="/categories/mehendi-artists/new-delhi"]')).not.toBeNull();
    expect(list.querySelector('a[href="/explore?category=mehendi-artists&city=Pune"]')).not.toBeNull();
    expect(list.querySelector('a[href*="Kochi"]')).toBeNull();
  });

  it("sets its title, canonical address and a breadcrumb trail, but no other structured data", async () => {
    await open("/categories/mehendi-artists");
    await screen.findByText("Artist 1");
    expect(document.title).toBe("Mehendi artists in India | Cultgig");
    expect(document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href).toBe("https://www.cultgig.com/categories/mehendi-artists");
    const blocks = schemas();
    expect(blocks.map((block) => block["@type"])).toEqual(["BreadcrumbList"]);
    expect(blocks[0].itemListElement.map((item: { name: string }) => item.name)).toEqual(["Home", "Categories", "Mehendi artists"]);
    expect(robots()).toBeUndefined();
  });

  it("paginates with the search cursor and does not repeat artists", async () => {
    const user = userEvent.setup();
    const search = vi.fn<Search>(async (input) => input.cursor
      ? page([card(12), card(13)], null)
      : page(Array.from({ length: 12 }, (_, i) => card(i + 1)), "next-page", 14));
    await open("/categories/mehendi-artists", search);
    await screen.findByText("Artist 12");
    expect(screen.queryByText("Artist 13")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show more artists" }));
    await screen.findByText("Artist 13");
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ category: "mehendi-artists", cursor: "next-page" }));
    expect(screen.getAllByText("Artist 12")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Show more artists" })).not.toBeInTheDocument();
  });

  it("keeps the artists on screen and offers a retry when the next page fails", async () => {
    const user = userEvent.setup();
    const search = vi.fn<Search>(async (input) => {
      if (input.cursor) throw new Error("offline");
      return page([card(1)], "next-page", 30);
    });
    await open("/categories/mehendi-artists", search);
    await screen.findByText("Artist 1");
    await user.click(screen.getByRole("button", { name: "Show more artists" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByText("Artist 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show more artists" })).toBeEnabled();
  });

  it("says plainly that a category has no artists yet and still offers Post a gig", async () => {
    await open("/categories/tattoo-artists", async () => page([]));
    expect(await screen.findByText(/No tattoo studios profiles yet/i)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "Post a gig" }).length).toBeGreaterThan(0);
  });

  it("is a noindex not-found page for a category that does not exist", async () => {
    await open("/categories/not-a-real-category");
    expect(await screen.findByText("That category doesn't exist")).toBeInTheDocument();
    expect(robots()).toBe("noindex,follow");
    expect(schemas()).toEqual([]);
  });
});

describe("category and city page", () => {
  it("searches the category and city together and has its own title, blurb and breadcrumbs", async () => {
    const { spy } = await open("/categories/mehendi-artists/jaipur");
    expect(await screen.findByRole("heading", { level: 1, name: "Mehendi artists in Jaipur" })).toBeInTheDocument();
    expect(screen.getByText(/Mehendi is part of nearly every wedding in Rajasthan/)).toBeInTheDocument();
    await screen.findByText("Artist 1");
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ category: "mehendi-artists", city: "Jaipur", limit: 12 }));
    expect(document.title).toBe("Mehendi artists in Jaipur | Cultgig");
    expect(document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href).toBe("https://www.cultgig.com/categories/mehendi-artists/jaipur");
    expect(schemas()[0].itemListElement.map((item: { name: string }) => item.name)).toEqual(["Home", "Categories", "Mehendi artists", "Jaipur"]);
    expect(screen.getAllByRole("link", { name: "Post a gig" })[0]).toHaveAttribute("href", "/client/gigs/new?category=mehendi-artists&city=Jaipur");
    // The other curated city for this category is linked; this city is not linked to itself.
    expect(document.querySelector('a[href="/categories/mehendi-artists/new-delhi"]')).not.toBeNull();
    expect(document.querySelector('#cities-heading ~ ul a[href="/categories/mehendi-artists/jaipur"]')).toBeNull();
    expect(robots()).toBeUndefined();
  });

  it("paginates like the category page", async () => {
    const user = userEvent.setup();
    const search = vi.fn<Search>(async (input) => input.cursor ? page([card(3)]) : page([card(1), card(2)], "c2", 3));
    await open("/categories/mehendi-artists/jaipur", search);
    await user.click(await screen.findByRole("button", { name: "Show more artists" }));
    await screen.findByText("Artist 3");
    expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ city: "Jaipur", cursor: "c2" }));
  });

  it("is kept out of the index while it has no artists", async () => {
    await open("/categories/mehendi-artists/jaipur", async () => page([]));
    expect(await screen.findByText(/No mehendi profiles in Jaipur yet/i)).toBeInTheDocument();
    await waitFor(() => expect(robots()).toBe("noindex,follow"));
  });

  it("does not exist for pairs that are not on the list, so no thin pages appear", async () => {
    const { spy } = await open("/categories/mehendi-artists/mumbai");
    expect(await screen.findByText("That page doesn't exist")).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
    expect(robots()).toBe("noindex,follow");
  });
});

describe("home page artist strip", () => {
  function wrapper(client = createQueryClient(), backend = createDemoBackend({ store: createMemoryStore() })) {
    return { backend, client, Wrapper: ({ children }: { children: ReactNode }) => (
      <MarketplaceProvider backend={backend}><QueryClientProvider client={client}>{children}</QueryClientProvider></MarketplaceProvider>
    ) };
  }

  it("asks for four artists with searchArtists, and reuses them for ten minutes", async () => {
    const { backend, client, Wrapper } = wrapper();
    const spy = vi.spyOn(backend.market, "searchArtists").mockResolvedValue(page([card(1), card(2), card(3), card(4)]));
    const first = renderHook(() => useFeaturedArtists(), { wrapper: Wrapper });
    await waitFor(() => expect(first.result.current.items).toHaveLength(4));
    expect(spy).toHaveBeenCalledWith({ sort: "best", limit: 4 });
    first.unmount();

    // A second visit to the home page inside the window costs no request.
    const second = renderHook(() => useFeaturedArtists(), { wrapper: Wrapper });
    expect(second.result.current.items).toHaveLength(4);
    await act(async () => { await Promise.resolve(); });
    expect(spy).toHaveBeenCalledTimes(1);
    const state = client.getQueryCache().getAll()[0]!;
    expect(state.isStaleByTime(FEATURED_ARTISTS_STALE_MS - 1)).toBe(false);
    expect(FEATURED_ARTISTS_STALE_MS).toBe(10 * 60_000);
  });

  it("reports a failure without throwing", async () => {
    const { backend, Wrapper } = wrapper(createQueryClient());
    vi.spyOn(backend.market, "searchArtists").mockRejectedValue(new Error("down"));
    const hook = renderHook(() => useFeaturedArtists(), { wrapper: Wrapper });
    await waitFor(() => expect(hook.result.current.error).toMatch(/couldn't load artists/));
    expect(hook.result.current.items).toEqual([]);
  });
});

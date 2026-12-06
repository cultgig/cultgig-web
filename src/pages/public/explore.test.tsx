import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { resolveRoute } from "@/app/routes";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ArtistCardDto, SearchArtistsInput, SearchArtistsResult } from "@/domain/artistSearch";
import { DomainError } from "@/domain/errors";
import { createQueryClient } from "@/lib/queryClient";
import { RouterProvider, useRouter } from "@/lib/router";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";
import { resetExplorePrefillForTests } from "./ExplorePage";

function Routes() {
  const { pathname, search } = useRouter();
  return (
    <>
      <p data-testid="address">{pathname + search}</p>
      <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>
    </>
  );
}

type Backend = ReturnType<typeof createDemoBackend>;

function card(n: number, extra: Partial<ArtistCardDto> = {}): ArtistCardDto {
  return {
    id: `artist-${n}`, slug: `artist-${n}`, displayName: `Artist ${n}`, city: "Mumbai", primaryCategory: "singers-and-vocalists",
    specialtyChips: ["Wedding", "Sangeet", "Corporate", "Birthday"], coverPublicId: "", avatarPublicId: "",
    fromPricePaise: 500_000, ratingAvg: 4.5, ratingCount: 12, responseLabel: "Replies in a day", ...extra,
  };
}
const page = (items: ArtistCardDto[], nextCursor: string | null = null, approximateCount = items.length): SearchArtistsResult => ({ items, nextCursor, totalIsApproximate: true, approximateCount });

async function open(path: string, options: { user?: string; search?: (input: SearchArtistsInput) => Promise<SearchArtistsResult> } = {}) {
  window.history.pushState(null, "", path);
  const backend: Backend = createDemoBackend({ store: createMemoryStore() });
  if (options.user) await backend.auth.signInAsDemoUser!(options.user);
  const spy = vi.spyOn(backend.market, "searchArtists").mockImplementation(options.search ?? (async () => page([card(1), card(2)])));
  render(
    <RouterProvider>
      <MarketplaceProvider backend={backend}>
        <QueryClientProvider client={createQueryClient()}>
          <TooltipProvider>
            <Routes />
          </TooltipProvider>
        </QueryClientProvider>
      </MarketplaceProvider>
    </RouterProvider>,
  );
  return { backend, spy };
}

const address = () => screen.getByTestId("address").textContent;
const lastInput = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.at(-1)![0] as SearchArtistsInput;

beforeEach(() => {
  resetExplorePrefillForTests();
  window.scrollTo = () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
});

describe("filters live in the address bar", () => {
  it("reads every filter from the URL and sends the matching search", async () => {
    const { spy } = await open("/explore?q=sufi&category=singers-and-vocalists&city=Pune&price=5k_15k&rating=4&date=2099-03-10&event=wedding&sort=rating");
    await screen.findByText(/artists found/);
    expect(lastInput(spy)).toMatchObject({
      q: "sufi", category: "singers-and-vocalists", city: "Pune", minPricePaise: 500_000, maxPricePaise: 1_500_000,
      minRating: 4, availableOn: "2099-03-10", eventType: "wedding", sort: "rating",
    });
    expect(screen.getByRole("button", { name: "Vocalists" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("searchbox", { name: "Search artists" })).toHaveValue("sufi");
  });

  it("writes a chosen filter to the URL, and Back undoes it", async () => {
    const user = userEvent.setup();
    const { spy } = await open("/explore");
    await screen.findByText(/artists found/);
    await user.click(screen.getByRole("button", { name: "Vocalists" }));
    expect(address()).toBe("/explore?category=singers-and-vocalists");
    await waitFor(() => expect(lastInput(spy)).toMatchObject({ category: "singers-and-vocalists" }));
    act(() => window.history.back());
    await waitFor(() => expect(address()).toBe("/explore"));
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  });

  it("ignores values the server would refuse", async () => {
    const { spy } = await open("/explore?category=nope&price=free&rating=2&sort=drop");
    await screen.findByText(/artists found/);
    expect(lastInput(spy)).toEqual({ sort: "best", limit: 24 });
  });
});

describe("typed search", () => {
  it("waits 350ms, needs 2 characters, and searches once for a burst of typing", async () => {
    const { spy } = await open("/explore");
    await screen.findByText(/artists found/);
    const box = screen.getByRole("searchbox", { name: "Search artists" });
    const callsBefore = spy.mock.calls.length;

    fireEvent.change(box, { target: { value: "s" } });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(address()).toBe("/explore");
    expect(spy.mock.calls.length).toBe(callsBefore);

    fireEvent.change(box, { target: { value: "su" } });
    fireEvent.change(box, { target: { value: "sufi" } });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(address()).toBe("/explore");
    await waitFor(() => expect(address()).toBe("/explore?q=sufi"), { timeout: 1500 });
    await waitFor(() => expect(lastInput(spy)).toMatchObject({ q: "sufi" }));
    expect(spy.mock.calls.filter(([input]) => (input as SearchArtistsInput).q).length).toBe(1);
    expect(box).toHaveValue("sufi");
  });

  it("clears the search when the box is emptied", async () => {
    await open("/explore?q=sufi");
    const box = await screen.findByRole("searchbox", { name: "Search artists" });
    fireEvent.change(box, { target: { value: "" } });
    await waitFor(() => expect(address()).toBe("/explore"), { timeout: 1500 });
  });
});

describe("results", () => {
  it("pages with Show more and never shows an artist twice", async () => {
    const user = userEvent.setup();
    const search = vi.fn(async (input: SearchArtistsInput) => (input.cursor
      ? page([card(2), card(3)], "c2")
      : page([card(1), card(2)], "c1", 40)));
    search.mockImplementationOnce(async () => page([card(1), card(2)], "c1", 40))
      .mockImplementationOnce(async () => page([card(2), card(3)], null, 40));
    await open("/explore", { search });
    await screen.findByRole("link", { name: /Artist 1,/ });
    expect(screen.getByRole("status")).toHaveTextContent("40 artists found");
    await user.click(screen.getByRole("button", { name: "Show more artists" }));
    await screen.findByRole("link", { name: /Artist 3,/ });
    expect(screen.getAllByRole("link", { name: /^Artist \d+,/ })).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Show more artists" })).not.toBeInTheDocument();
  });

  it("makes each card one link with a full accessible name, three chips and its own save button", async () => {
    await open("/explore", { search: async () => page([card(1, { isAvailableOnRequestedDate: true })]) });
    const link = await screen.findByRole("link", { name: /Artist 1,/ });
    expect(link).toHaveAccessibleName("Artist 1, Singers & vocalists in Mumbai. From ₹5,000, rated 4.5 from 12 reviews. Available on your date.");
    const article = link.closest("article")!;
    expect(within(article).getAllByRole("listitem")).toHaveLength(3);
    expect(within(article).getByText("Available")).toBeInTheDocument();
    expect(within(article).getAllByRole("link")).toHaveLength(1);
    expect(within(article).getByRole("button", { name: "Save artist" })).toHaveAttribute("aria-pressed", "false");
  });

  it("asks a signed-out visitor to sign in to save, and returns them to the same search", async () => {
    const user = userEvent.setup();
    await open("/explore?city=Pune&sort=rating");
    await user.click((await screen.findAllByRole("button", { name: "Save artist" }))[0]!);
    expect(address()).toBe(`/sign-in?redirect=${encodeURIComponent("/explore?city=Pune&sort=rating")}`);
  });

  it("lets a signed-in client save from the grid", async () => {
    const user = userEvent.setup();
    const { backend } = await open("/explore", { user: "demo-client-zoe", search: async () => page([card(1, { id: "demo-artist-profile" })]) });
    const toggle = vi.spyOn(backend.market, "toggleSavedArtist").mockResolvedValue(undefined as never);
    await user.click(await screen.findByRole("button", { name: "Save artist" }));
    await waitFor(() => expect(toggle).toHaveBeenCalledWith("demo-artist-profile", true));
  });

  it("shows a skeleton grid on first load", async () => {
    await open("/explore", { search: () => new Promise(() => undefined) });
    expect(await screen.findByTestId("results-skeleton")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Loading artists");
  });

  it("renders only the rows on screen once a result set passes 60 cards", async () => {
    await open("/explore", { search: async () => page(Array.from({ length: 80 }, (_, n) => card(n + 1)), null, 80) });
    await screen.findByRole("list", { name: "Artists" });
    const rendered = document.querySelectorAll("article").length;
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThan(80);
    expect(screen.getByRole("status")).toHaveTextContent("80 artists found");
  });
});

describe("empty, error and offline", () => {
  it("offers a one-tap reset and a gig when nothing matches", async () => {
    const user = userEvent.setup();
    await open("/explore?city=Pune&rating=4", { search: async () => page([]) });
    expect(await screen.findByText("No artists match these filters")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Post a gig instead" })).toHaveAttribute("href", "/client/gigs/new");
    await user.click(screen.getByRole("button", { name: "Clear all filters" }));
    expect(address()).toBe("/explore");
  });

  it("explains a failed search and retries it", async () => {
    const user = userEvent.setup();
    let fail = true;
    await open("/explore", { search: async () => { if (fail) throw new DomainError("invalid_input", "That search isn't allowed."); return page([card(1)]); } });
    expect(await screen.findByText("We couldn't load artists")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("That search isn't allowed.");
    fail = false;
    await user.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByRole("link", { name: /Artist 1,/ })).toBeInTheDocument();
  });

  it("warns when the connection is gone", async () => {
    Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
    await open("/explore");
    expect(await screen.findByText("You're offline")).toBeInTheDocument();
  });
});

describe("post a gig prompt", () => {
  it("sticks to the bottom on mobile for signed-out visitors", async () => {
    await open("/explore");
    const link = (await screen.findAllByRole("link", { name: "Post a gig" })).find((item) => item.closest(".fixed"));
    expect(link).toHaveAttribute("href", "/client/gigs/new");
  });

  it("is not shown to an artist", async () => {
    await open("/explore", { user: "demo-artist-rhea" });
    await screen.findByText(/artists found/);
    expect(document.querySelector(".fixed a[href='/client/gigs/new']")).toBeNull();
  });
});

import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { resolveRoute } from "@/app/routes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import type { ArtistCardDto } from "@/domain/artistSearch";
import { DomainError } from "@/domain/errors";
import { DAILY_INQUIRY_LIMIT } from "@/domain/inquiries";
import { FEES } from "@/domain/fees";
import type { PublicArtistProfileDto, SavedArtistCard, SavedArtistsPage } from "@/domain/publicProfile";
import { createQueryClient } from "@/lib/queryClient";
import { RouterProvider, useRouter } from "@/lib/router";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";
import { clientFeeLine } from "@/features/profile/feeLine";
import { addDays, todayDateOnly } from "@/utils/format";

// The calendar popover is not what these tests are about: a plain input stands in for it.
vi.mock("@/components/shared/primitives", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/shared/primitives")>()),
  DatePicker: ({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) => (
    <input id={id} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));

function Routes() {
  const { pathname } = useRouter();
  return <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>;
}

type Backend = ReturnType<typeof createDemoBackend>;

function saved(n: number, extra: Partial<ArtistCardDto> = {}): SavedArtistCard {
  return {
    id: `artist-${n}`, slug: `artist-${n}`, displayName: `Artist ${n}`, city: "Mumbai", primaryCategory: "singers-and-vocalists",
    specialtyChips: ["Wedding"], coverPublicId: "", avatarPublicId: "", fromPricePaise: 500_000 * n, ratingAvg: 4.5, ratingCount: n,
    responseLabel: "Replies the same day", savedAt: "2026-12-01T00:00:00.000Z", ...extra,
  };
}
const savedPage = (items: SavedArtistCard[], extra: Partial<SavedArtistsPage> = {}): SavedArtistsPage => ({ items, nextCursor: null, hiddenCount: 0, ...extra });

async function open(path: string, setup?: (backend: Backend) => void) {
  window.history.pushState(null, "", path);
  const backend: Backend = createDemoBackend({ store: createMemoryStore() });
  await backend.auth.signInAsDemoUser!("demo-client-zoe");
  setup?.(backend);
  render(
    <RouterProvider>
      <MarketplaceProvider backend={backend}>
        <QueryClientProvider client={createQueryClient()}>
          <TooltipProvider>
            <Toaster />
            <Routes />
          </TooltipProvider>
        </QueryClientProvider>
      </MarketplaceProvider>
    </RouterProvider>,
  );
  return backend;
}

// The first visit to a route loads its code, which can take longer than the default wait.
configure({ asyncUtilTimeout: 5_000 });
vi.setConfig({ testTimeout: 20_000 });

beforeEach(() => {
  window.scrollTo = () => undefined;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.setPointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function profile(overrides: Partial<PublicArtistProfileDto> = {}): PublicArtistProfileDto {
  const today = new Date();
  const availability: Record<string, boolean> = {};
  for (let i = 0; i < 60; i += 1) {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i)).toISOString().slice(0, 10);
    availability[date] = i % 2 === 0;
  }
  return {
    id: "artist-rhea", slug: "rhea-kapoor-acoustic", displayName: "Rhea Kapoor", tagline: "Acoustic sets", bio: "Singer-songwriter.",
    primaryCategory: "singers-and-vocalists", city: "Mumbai", state: "Maharashtra", coverPublicId: "", avatarPublicId: "",
    ratingAvg: 4.8, ratingCount: 6, responseLabel: "Replies within an hour", completedBookings: 3, languages: ["Hindi", "English"],
    travel: { mode: "flexible", radiusKm: 50, cities: ["Pune"] },
    services: [{ id: "s1", title: "Wedding set", fromPricePaise: 2_500_000, unit: "per event", inclusions: ["Sound check"] }],
    portfolio: {
      items: [
        { id: "p1", kind: "video", title: "Live reel", caption: "", publicId: "", url: "https://example.test/v.mp4", posterUrl: "https://example.test/poster.jpg", durationSec: 30 },
        { id: "p2", kind: "audio", title: "Demo track", caption: "", publicId: "", url: "https://example.test/a.mp3", posterUrl: "", durationSec: 60 },
      ],
      nextCursor: null,
    },
    reviews: { items: [{ id: "r1", rating: 5, text: "Wonderful evening", artistReply: "Thank you!", createdAt: "2026-11-01T00:00:00.000Z" }], nextCursor: null },
    availability,
    ...overrides,
  };
}

async function fillQuote(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) {
  await user.type(within(dialog).getByLabelText(/Event title/), "Sangeet");
  await user.click(within(dialog).getByRole("combobox"));
  await user.click(await screen.findByRole("option", { name: "Wedding" }));
  fireEvent.change(within(dialog).getByLabelText(/^Date/), { target: { value: addDays(todayDateOnly(), 30) } });
  await user.type(within(dialog).getByLabelText(/Message/), "Are you free for our event?");
  await user.click(within(dialog).getByRole("button", { name: "Request quote" }));
}

describe("artist profile as the client's decision screen", () => {
  it("shows the actions, services, reviews with replies and the fee line from the fee settings", async () => {
    await open("/artists/rhea-kapoor-acoustic", (b) => { vi.spyOn(b.market, "getPublicArtistProfile").mockResolvedValue(profile()); });
    expect(await screen.findByRole("heading", { level: 1, name: "Rhea Kapoor" })).toBeVisible();
    const panel = screen.getByTestId("action-panel");
    expect(within(panel).getByRole("button", { name: "Request a quote" })).toBeVisible();
    expect(within(panel).getByRole("button", { name: "Message" })).toBeVisible();
    expect(within(panel).getByRole("button", { name: /save/i })).toBeVisible();
    expect(within(panel).getByText("You pay the agreed amount plus a Cultgig service fee of 5% (minimum ₹49).")).toBeVisible();
    expect(clientFeeLine()).toContain(`${FEES.clientFeeRate * 100}%`);
    expect(screen.getByText("Wedding set")).toBeVisible();
    expect(screen.getByText("Sound check")).toBeVisible();
    expect(screen.getByText("Wonderful evening")).toBeVisible();
    expect(screen.getByText("Thank you!")).toBeVisible();
    expect(within(panel).getByRole("button", { name: /Report this profile/ })).toBeVisible();
  });

  it("opens media in a lightbox without autoplay, and shows availability only as available or unavailable", async () => {
    const user = userEvent.setup();
    await open("/artists/rhea-kapoor-acoustic", (b) => { vi.spyOn(b.market, "getPublicArtistProfile").mockResolvedValue(profile()); });
    await user.click(await screen.findByRole("button", { name: /Open video: Live reel/ }));
    const dialog = await screen.findByRole("dialog");
    const video = dialog.querySelector("video")!;
    expect(video).toHaveAttribute("poster", "https://example.test/poster.jpg");
    expect(video).toHaveAttribute("preload", "none");
    expect(video).not.toHaveAttribute("autoplay");
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: /Open audio: Demo track/ }));
    const audio = (await screen.findByRole("dialog")).querySelector("audio")!;
    expect(audio).toHaveAttribute("preload", "none");
    expect(audio).not.toHaveAttribute("autoplay");
    await user.keyboard("{Escape}");
    const days = document.querySelectorAll("[data-available]");
    expect(days).toHaveLength(60);
    expect(document.body.textContent).not.toMatch(/booked|blocked|hold/i);
  });

  it("pages portfolio and reviews on request", async () => {
    const user = userEvent.setup();
    const backend = await open("/artists/rhea-kapoor-acoustic", (b) => {
      vi.spyOn(b.market, "getPublicArtistProfile").mockResolvedValue(profile({
        portfolio: { items: profile().portfolio.items, nextCursor: { order: 1, id: "p2" } },
        reviews: { items: profile().reviews.items, nextCursor: { createdAt: "2026-11-01T00:00:00.000Z", id: "r1" } },
      }));
    });
    const more = vi.spyOn(backend.market, "getPublicArtistProfile");
    more.mockImplementation((async (_slug: string, page?: { portfolioCursor?: unknown; reviewCursor?: unknown }) => {
      if (page?.portfolioCursor) return { portfolio: { items: [{ id: "p3", kind: "image", title: "Stage shot", caption: "", publicId: "", url: "https://example.test/i.jpg", posterUrl: "", durationSec: null }], nextCursor: null } };
      if (page?.reviewCursor) return { reviews: { items: [{ id: "r2", rating: 4, text: "Great energy", artistReply: "", createdAt: "2026-10-01T00:00:00.000Z" }], nextCursor: null } };
      return profile({
        portfolio: { items: profile().portfolio.items, nextCursor: { order: 1, id: "p2" } },
        reviews: { items: profile().reviews.items, nextCursor: { createdAt: "2026-11-01T00:00:00.000Z", id: "r1" } },
      });
    }) as never);
    await user.click(await screen.findByRole("button", { name: "Show more work" }));
    expect(await screen.findByRole("button", { name: /Open photo: Stage shot/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Load more reviews" }));
    expect(await screen.findByText("Great energy")).toBeVisible();
    expect(more).toHaveBeenCalledWith("rhea-kapoor-acoustic", { portfolioCursor: { order: 1, id: "p2" } });
    expect(more).toHaveBeenCalledWith("rhea-kapoor-acoustic", { reviewCursor: { createdAt: "2026-11-01T00:00:00.000Z", id: "r1" } });
  });

  it("has an error state with retry and a not-found state", async () => {
    const user = userEvent.setup();
    let calls = 0;
    await open("/artists/rhea-kapoor-acoustic", (b) => {
      vi.spyOn(b.market, "getPublicArtistProfile").mockImplementation(async () => {
        calls += 1;
        if (calls <= 2) throw new Error("offline");
        return profile();
      });
    });
    await user.click(await screen.findByRole("button", { name: /try again|retry/i }));
    expect(await screen.findByRole("heading", { level: 1, name: "Rhea Kapoor" })).toBeVisible();
  });

  it("says when the artist isn't available", async () => {
    await open("/artists/gone", (b) => { vi.spyOn(b.market, "getPublicArtistProfile").mockRejectedValue(new DomainError("not_found", "This artist profile isn't available.")); });
    expect(await screen.findByText("This artist profile isn't available")).toBeVisible();
  });
});

describe("saved artists", () => {
  it("shows an empty state that leads to explore", async () => {
    await open("/client/saved", (b) => { vi.spyOn(b.market, "listSavedArtists").mockResolvedValue(savedPage([])); });
    expect(await screen.findByText("You haven't saved any artists")).toBeVisible();
    expect(screen.getByRole("link", { name: "Explore artists" })).toHaveAttribute("href", "/explore");
  });

  it("reports saved artists that are no longer available", async () => {
    await open("/client/saved", (b) => { vi.spyOn(b.market, "listSavedArtists").mockResolvedValue(savedPage([saved(1)], { hiddenCount: 2 })); });
    expect(await screen.findByText(/2 saved artists aren't shown/)).toBeVisible();
  });

  it("removes with undo", async () => {
    const user = userEvent.setup();
    let toggle!: ReturnType<typeof vi.spyOn>;
    await open("/client/saved", (b) => {
      vi.spyOn(b.market, "listSavedArtists").mockResolvedValue(savedPage([saved(1), saved(2)]));
      toggle = vi.spyOn(b.market, "toggleSavedArtist").mockImplementation(async (_id, on) => on === true);
    });
    await screen.findByText("Select Artist 1");
    await user.click(await screen.findByRole("button", { name: "Remove Artist 1" }));
    await waitFor(() => expect(screen.queryByLabelText(/^Artist 1,/)).toBeNull());
    expect(toggle).toHaveBeenCalledWith("artist-1", false);
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(toggle).toHaveBeenCalledWith("artist-1", true);
    await waitFor(() => expect(screen.getByRole("link", { name: /^Artist 1,/ })).toBeVisible());
  });

  it("limits a bulk quote request to five artists", async () => {
    const user = userEvent.setup();
    await open("/client/saved", (b) => { vi.spyOn(b.market, "listSavedArtists").mockResolvedValue(savedPage([1, 2, 3, 4, 5, 6].map((n) => saved(n)))); });
    for (const n of [1, 2, 3, 4, 5]) await user.click(await screen.findByRole("checkbox", { name: `Select Artist ${n}` }));
    expect(screen.getByRole("checkbox", { name: "Select Artist 6" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Request quotes from selected" })).toBeEnabled();
  });

  it("opens the quote request once per selected artist, in order", async () => {
    const user = userEvent.setup();
    let create!: ReturnType<typeof vi.spyOn>;
    await open("/client/saved", (b) => {
      vi.spyOn(b.market, "listSavedArtists").mockResolvedValue(savedPage([saved(1), saved(2), saved(3)]));
      create = vi.spyOn(b.market, "createInquiry").mockResolvedValue("conv-1");
    });
    for (const n of [1, 3]) await user.click(await screen.findByRole("checkbox", { name: `Select Artist ${n}` }));
    await user.click(screen.getByRole("button", { name: "Request quotes from selected" }));
    for (const name of ["Artist 1", "Artist 3"]) {
      const dialog = await screen.findByRole("dialog", { name: `Request a quote from ${name}` });
      await fillQuote(user, dialog);
      await waitFor(() => expect(screen.queryByRole("dialog", { name: `Request a quote from ${name}` })).toBeNull());
    }
    expect(create).toHaveBeenCalledTimes(2);
    expect((create.mock.calls as unknown[][]).map((call) => (call[0] as { artistProfileId: string }).artistProfileId)).toEqual(["artist-1", "artist-3"]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it(`stops asking once the daily limit of ${DAILY_INQUIRY_LIMIT} is reached`, async () => {
    const user = userEvent.setup();
    await open("/client/saved", (b) => {
      vi.spyOn(b.market, "listSavedArtists").mockResolvedValue(savedPage([saved(1), saved(2)]));
      vi.spyOn(b.market, "createInquiry").mockRejectedValue(new DomainError("rate_limited", "You've reached today's limit."));
    });
    for (const n of [1, 2]) await user.click(await screen.findByRole("checkbox", { name: `Select Artist ${n}` }));
    await user.click(screen.getByRole("button", { name: "Request quotes from selected" }));
    const dialog = await screen.findByRole("dialog", { name: "Request a quote from Artist 1" });
    await fillQuote(user, dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText(new RegExp(`up to ${DAILY_INQUIRY_LIMIT} new inquiries a day`))).toBeVisible();
  });

  it("compares up to three saved artists from card data, and checks a date", async () => {
    const user = userEvent.setup();
    await open("/client/saved", (b) => {
      vi.spyOn(b.market, "listSavedArtists").mockResolvedValue(savedPage([1, 2, 3, 4].map((n) => saved(n))));
      vi.spyOn(b.market, "getPublicAvailability").mockImplementation(async (slug, from) => ({ dates: [{ date: from, available: slug === "artist-1" }] }));
    });
    await user.click(await screen.findByRole("checkbox", { name: "Select Artist 1" }));
    expect(screen.getByRole("button", { name: /Compare/ })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "Select Artist 2" }));
    await user.click(screen.getByRole("button", { name: /Compare/ }));
    const table = await screen.findByRole("table", { name: /Comparison/ });
    expect(within(table).getByRole("columnheader", { name: "Artist 2" })).toBeVisible();
    expect(within(table).getByText("₹10,000")).toBeVisible();
    await user.type(screen.getByLabelText("Check a date"), addDays(todayDateOnly(), 10));
    expect(await within(table).findByText("Available")).toBeVisible();
    expect(within(table).getByText("Not available")).toBeVisible();
    await user.click(screen.getByRole("checkbox", { name: "Select Artist 3" }));
    await user.click(screen.getByRole("checkbox", { name: "Select Artist 4" }));
    expect(screen.getByRole("button", { name: /Compare/ })).toBeDisabled();
  });

  it("shows a retryable error state", async () => {
    const user = userEvent.setup();
    let calls = 0;
    await open("/client/saved", (b) => {
      vi.spyOn(b.market, "listSavedArtists").mockImplementation(async () => {
        calls += 1;
        if (calls <= 2) throw new Error("offline");
        return savedPage([saved(1)]);
      });
    });
    await user.click(await screen.findByRole("button", { name: /try again|retry/i }));
    expect(await screen.findByRole("link", { name: /^Artist 1,/ })).toBeVisible();
  });
});

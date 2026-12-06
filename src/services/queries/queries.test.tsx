import type { PropsWithChildren } from "react";
import { QueryClientProvider, type InfiniteData } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { DomainError, isDomainError } from "@/domain/errors";
import type { SearchArtistsResult } from "@/domain/artistSearch";
import type { BookingDetails, ChatMessagePage, MarketplaceSnapshot, PublicArtistResult } from "@/services/backend/types";
import type { EventGig, GigApplication, ConversationThread, MarketplaceNotification } from "@/types/marketplace";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";
import { createQueryClient } from "@/lib/queryClient";
import {
  useArtist,
  useBooking,
  useClientDashboard,
  useConversations,
  useGigApplicants,
  useMessages,
  useMyGigs,
  useNotifications,
  useSearchArtists,
} from "./index";

const clients: ReturnType<typeof createQueryClient>[] = [];

function setup() {
  const backend = createDemoBackend({ store: createMemoryStore() });
  const client = createQueryClient();
  clients.push(client);
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>
      <MarketplaceProvider backend={backend}>{children}</MarketplaceProvider>
    </QueryClientProvider>
  );
  return { backend, wrapper };
}

afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clear();
});

describe("marketplace queries", () => {
  it("exposes typed data for each backend query", () => {
    expectTypeOf<ReturnType<typeof useSearchArtists>["data"]>()
      .toEqualTypeOf<InfiniteData<SearchArtistsResult, string | undefined> | undefined>();
    expectTypeOf<ReturnType<typeof useArtist>["data"]>().toEqualTypeOf<PublicArtistResult | undefined>();
    expectTypeOf<ReturnType<typeof useClientDashboard>["data"]>().toEqualTypeOf<MarketplaceSnapshot | undefined>();
    expectTypeOf<ReturnType<typeof useMyGigs>["data"]>().toEqualTypeOf<EventGig[] | undefined>();
    expectTypeOf<ReturnType<typeof useGigApplicants>["data"]>().toEqualTypeOf<GigApplication[] | undefined>();
    expectTypeOf<ReturnType<typeof useBooking>["data"]>().toEqualTypeOf<BookingDetails | undefined>();
    expectTypeOf<ReturnType<typeof useConversations>["data"]>().toEqualTypeOf<ConversationThread[] | undefined>();
    expectTypeOf<ReturnType<typeof useMessages>["data"]>().toEqualTypeOf<ChatMessagePage | undefined>();
    expectTypeOf<ReturnType<typeof useNotifications>["data"]>().toEqualTypeOf<MarketplaceNotification[] | undefined>();
  });

  it("returns artist search pages through the backend interface", async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useSearchArtists({ limit: 2 }), { wrapper });

    await waitFor(() => expect(result.current.data?.pages[0]?.items.length).toBeGreaterThan(0));
    expect(result.current.data?.pages[0]?.items[0]?.slug).toEqual(expect.any(String));
  });

  it("preserves DomainError instances and codes without retrying client errors", async () => {
    const { backend, wrapper } = setup();
    const failure = new DomainError("forbidden", "This search is forbidden.");
    const searchArtists = vi.spyOn(backend.market, "searchArtists").mockRejectedValue(failure);
    const { result } = renderHook(() => useSearchArtists({ q: "forbidden-query" }), { wrapper });

    await waitFor(() => expect(result.current.error).toBe(failure));
    expect(isDomainError(result.current.error) && result.current.error.code).toBe("forbidden");
    expect(searchArtists).toHaveBeenCalledTimes(1);
  });

  it("surfaces not_found from a single artist unchanged", async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useArtist("no-such-artist"), { wrapper });
    await waitFor(() => expect(isDomainError(result.current.error) && result.current.error.code).toBe("not_found"));
  });

  it("uses the shared defaults: one retry, never for client errors", () => {
    const defaults = createQueryClient().getDefaultOptions().queries!;
    expect(defaults).toMatchObject({ refetchOnWindowFocus: true, staleTime: 30_000, gcTime: 5 * 60_000 });
    const retry = defaults.retry as (count: number, error: unknown) => boolean;
    expect(retry(0, new Error("network"))).toBe(true);
    expect(retry(1, new Error("network"))).toBe(false);
    for (const code of ["forbidden", "not_found", "invalid_input", "unauthenticated", "conflict"] as const) {
      expect(retry(0, new DomainError(code, "no"))).toBe(false);
    }
  });
});

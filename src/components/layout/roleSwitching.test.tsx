import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveRoute } from "@/app/routes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MOBILE_BAR_SLOTS, workspaceNav } from "@/config/workspaceNav";
import { createQueryClient } from "@/lib/queryClient";
import { RouterProvider, useRouter } from "@/lib/router";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";
import { SiteHeader } from "./SiteHeader";

function Page() {
  const { pathname } = useRouter();
  return (
    <>
      <p data-testid="address">{pathname}</p>
      <SiteHeader />
      <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>
    </>
  );
}

async function visit(path: string, user: string) {
  window.history.pushState(null, "", path);
  const backend = createDemoBackend({ store: createMemoryStore() });
  await backend.auth.signInAsDemoUser!(user);
  render(
    <RouterProvider>
      <MarketplaceProvider backend={backend}>
        <QueryClientProvider client={createQueryClient()}>
          <TooltipProvider>
            <Page />
          </TooltipProvider>
        </QueryClientProvider>
      </MarketplaceProvider>
    </RouterProvider>,
  );
  return backend;
}

const sidebar = (role: "Artist" | "Client") => screen.findByRole("complementary", { name: `${role} workspace` });

beforeEach(() => {
  window.scrollTo = () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

describe("role switching", () => {
  it("changes the navigation and dashboard when someone with both roles switches mode", async () => {
    const user = userEvent.setup();
    const backend = await visit("/artist/dashboard", "demo-artist-meera");
    const artistNav = await sidebar("Artist");
    expect(within(artistNav).getByRole("link", { name: /My services/ })).toBeInTheDocument();
    expect(within(artistNav).queryByRole("link", { name: /Find artists/ })).not.toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: /Mode: Performing/ }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Hiring/ }));

    await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("/client/dashboard"));
    const clientNav = await sidebar("Client");
    for (const label of ["Dashboard", "Find artists", "My gigs", "Messages", "Bookings", "Payments", "Saved artists"]) {
      expect(within(clientNav).getByRole("link", { name: new RegExp(label) })).toBeInTheDocument();
    }
    expect(within(clientNav).queryByRole("link", { name: /My services/ })).not.toBeInTheDocument();
    // The choice is kept on the account, so another device opens in the same mode.
    expect((await backend.market.snapshot()).viewer?.activeRole).toBe("client");
  });

  it("shows no switcher to someone with one role, only a way to add the other", async () => {
    const user = userEvent.setup();
    const backend = await visit("/client/dashboard", "demo-client-zoe");
    await sidebar("Client");
    expect(screen.queryByRole("button", { name: /Switch mode/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Switch mode" })).not.toBeInTheDocument();
    const join = (await screen.findAllByRole("button", { name: /Also join as an artist/ }))[0]!;
    await user.click(join);
    await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("/onboarding/artist"));
    expect((await backend.market.me()).roles).toContain("artist");
  });

  it("offers the client role to an artist who has only one", async () => {
    await visit("/artist/dashboard", "demo-artist-rhea");
    await sidebar("Artist");
    expect((await screen.findAllByRole("button", { name: /Also join as a client/ })).length).toBeGreaterThan(0);
  });
});

describe("workspace navigation", () => {
  it("keeps the artist navigation as it was", () => {
    expect(workspaceNav.artist.map((item) => item.label)).toEqual([
      "Dashboard", "My profile", "Portfolio", "My services", "Discover gigs", "My applications", "Proposals",
      "Messages", "Bookings", "Availability", "Earnings", "Reviews", "Notifications", "Settings",
    ]);
  });

  it("gives the client role its own navigation, in order", () => {
    expect(workspaceNav.client.slice(0, 7).map((item) => item.label)).toEqual([
      "Dashboard", "Find artists", "My gigs", "Messages", "Bookings", "Payments", "Saved artists",
    ]);
  });

  it.each(["artist", "client"] as const)("puts at most five slots in the %s bottom bar, with the rest under More", (role) => {
    const onBar = workspaceNav[role].filter((item) => item.mobile);
    expect(onBar.length + 1).toBeLessThanOrEqual(MOBILE_BAR_SLOTS);
    expect(workspaceNav[role].length).toBeGreaterThan(onBar.length);
  });
});

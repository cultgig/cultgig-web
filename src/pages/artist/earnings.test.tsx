import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveRoute } from "@/app/routes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RouterProvider, useRouter } from "@/lib/router";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";

function Routes() {
  const { pathname } = useRouter();
  return <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>;
}

async function renderAt(path: string) {
  window.history.pushState(null, "", path);
  const store = createMemoryStore();
  const backend = createDemoBackend({ store, clock: () => new Date("2026-11-23T10:00:00Z") });
  await backend.auth.signInAsDemoUser!("demo-artist-rohan");
  render(
    <RouterProvider>
      <MarketplaceProvider backend={backend}>
        <TooltipProvider>
          <Routes />
        </TooltipProvider>
      </MarketplaceProvider>
    </RouterProvider>,
  );
  return backend;
}

beforeEach(() => {
  window.scrollTo = () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

afterEach(cleanup);

describe("earnings pages", () => {
  it("shows the five totals and an honest empty ledger in the demo", async () => {
    await renderAt("/artist/earnings");
    expect(await screen.findByText("No earnings yet")).toBeInTheDocument();
    for (const label of ["This month", "Held until completion", "Releasable / processing", "Paid out", "Lifetime"]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getByRole("button", { name: /Export CSV/ })).toBeDisabled();
  });

  it("saves a payout method and only ever shows it masked", async () => {
    const backend = await renderAt("/artist/earnings/payouts");
    await userEvent.type(await screen.findByLabelText("UPI ID"), "rohan.k@okaxis");
    await userEvent.click(screen.getByRole("button", { name: "Save payout method" }));
    expect(await screen.findByText("••••@okaxis")).toBeInTheDocument();
    expect(screen.getByLabelText("UPI ID")).toHaveValue("");
    expect(JSON.stringify(await backend.market.getPayoutSettings())).not.toContain("rohan.k");
  });
});

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveRoute } from "@/app/routes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RouterProvider, useRouter } from "@/lib/router";
import type { Backend, EarningsRow } from "@/services/backend/types";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";

function Routes() {
  const { pathname } = useRouter();
  return <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>;
}

async function renderAt(path: string, prepare?: (backend: Backend) => void) {
  window.history.pushState(null, "", path);
  const store = createMemoryStore();
  const backend = createDemoBackend({ store, clock: () => new Date("2026-11-23T10:00:00Z") });
  await backend.auth.signInAsDemoUser!("demo-artist-rohan");
  prepare?.(backend);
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

const row: EarningsRow = {
  payoutId: "p1",
  bookingId: "b1",
  eventTitle: "Sangeet night",
  eventDate: "2026-11-10",
  city: "Pune",
  clientName: "Riya",
  agreedPaise: 20_000_000,
  commissionPaise: 2_000_000,
  receivePaise: 18_000_000,
  status: "paid",
  bookedAt: "2026-11-01T10:00:00.000Z",
  releaseAfter: null,
  paidAt: "2026-11-12T10:00:00.000Z",
  utr: "412345678901",
};

describe("earnings pages", () => {
  it("lists a booking with commission shown separately and links its statement", async () => {
    await renderAt("/artist/earnings", (backend) => {
      backend.market.listEarnings = async () => ({ items: [row], nextCursor: null });
    });
    expect(await screen.findByRole("link", { name: "Commission statement for Sangeet night" })).toHaveAttribute("href", "/artist/earnings/statement/b1");
    for (const amount of ["₹2,00,000", "₹20,000", "₹1,80,000"]) expect(screen.getByText(amount)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Export CSV/ })).toBeEnabled();
  });

  it("prints a statement with the commission on its own line", async () => {
    await renderAt("/artist/earnings/statement/b1", (backend) => {
      backend.market.getCommissionStatement = async () => ({ ...row, artistName: "Meera Live" });
    });
    expect(await screen.findByText("Less: Cultgig commission")).toBeInTheDocument();
    expect(screen.getByText("− ₹20,000")).toBeInTheDocument();
    expect(screen.getByText("412345678901")).toBeInTheDocument();
    expect(screen.queryByText(/confirm with your CA/i)).not.toBeInTheDocument();
  });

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

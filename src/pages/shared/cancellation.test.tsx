import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveRoute } from "@/app/routes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ARTIST_CANCEL_WARNING } from "@/domain/cancellation";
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
  const backend = createDemoBackend({ store: createMemoryStore(), clock: () => new Date("2026-11-23T10:00:00Z") });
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

describe("cancellation and the staff area", () => {
  it("warns the artist about the refund and strike before cancelling", async () => {
    const backend = await renderAt("/bookings/booking-zoe-rohan");
    await userEvent.click(await screen.findByRole("button", { name: "Cancel booking" }));
    expect(screen.getByText(ARTIST_CANCEL_WARNING)).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "Reason" }), "Family emergency");
    await userEvent.click(screen.getByRole("button", { name: "Cancel booking" }));
    expect(await screen.findByRole("heading", { name: "Booking cancelled" })).toBeInTheDocument();
    expect((await backend.market.getBooking("booking-zoe-rohan")).status).toBe("cancelled");
  });

  it("raises a dispute from a booking that is under way, then takes more detail", async () => {
    const backend = await renderAt("/bookings/booking-zoe-rohan");
    await backend.market.markEventStarted("booking-zoe-rohan");
    await userEvent.click(await screen.findByRole("button", { name: "Raise a dispute" }));
    expect(screen.queryByRole("button", { name: "Report a problem" })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Problem"), "Venue closed");
    await userEvent.type(screen.getByLabelText("What happened?"), "The venue was locked when I arrived.");
    await userEvent.click(screen.getByRole("button", { name: "Raise dispute" }));
    expect(await screen.findByRole("button", { name: "Add your side of the dispute" })).toBeInTheDocument();
    expect((await backend.market.getBooking("booking-zoe-rohan")).status).toBe("disputed");
  });

  it("shows nothing from the staff area to a non-admin", async () => {
    await renderAt("/admin/payouts");
    expect(await screen.findAllByText("The staff area isn't part of the demo.")).not.toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Mark paid/ })).not.toBeInTheDocument();
  });
});

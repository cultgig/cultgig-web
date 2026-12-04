import { cleanup, render, screen, waitFor } from "@testing-library/react";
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

async function renderAt(path: string, signInAs: string) {
  window.history.pushState(null, "", path);
  const backend = createDemoBackend({ store: createMemoryStore(), clock: () => new Date("2026-11-23T10:00:00Z") });
  await backend.auth.signInAsDemoUser!(signInAs);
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

describe("booking pages", () => {
  it("lists the artist's bookings under the five tabs, with a calendar toggle", async () => {
    await renderAt("/artist/bookings", "demo-artist-rohan");
    expect(await screen.findByRole("tab", { name: "Upcoming (1)" })).toBeInTheDocument();
    for (const name of ["Awaiting payment (0)", "In progress (0)", "Completed (0)", "Cancelled (0)"]) {
      expect(screen.getByRole("tab", { name })).toBeInTheDocument();
    }
    expect(await screen.findByRole("link", { name: /Corporate dinner anchoring/ })).toHaveAttribute("href", "/bookings/booking-zoe-rohan");
    await userEvent.click(screen.getByRole("tab", { name: "Cancelled (0)" }));
    expect(await screen.findByText("No cancelled bookings")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: /Calendar/ }));
    expect(await screen.findByRole("grid")).toBeInTheDocument();
  });

  it("shows the next step, timeline and contacts on a confirmed booking", async () => {
    await renderAt("/bookings/booking-zoe-rohan", "demo-artist-rohan");
    expect(await screen.findByRole("heading", { name: "Confirmed. Get ready for the event" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Booking status timeline" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "zoe@demo.cultgig.local" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "+91 98200 00001" })).toBeInTheDocument();
    for (const name of ["Mark event completed", "Report a problem", "Cancel booking"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("says so when the other person hasn't shared a phone number", async () => {
    await renderAt("/bookings/booking-zoe-rohan", "demo-client-zoe");
    expect(await screen.findByText("Rohan Sen hasn't shared a phone number.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark event completed" })).not.toBeInTheDocument();
  });

  it("moves to completion pending when the artist marks the event completed", async () => {
    const backend = await renderAt("/bookings/booking-zoe-rohan", "demo-artist-rohan");
    await userEvent.click(await screen.findByRole("button", { name: "Mark event completed" }));
    await userEvent.click(await screen.findByRole("button", { name: "Mark event completed" }));
    expect(await screen.findByRole("heading", { name: "Waiting for the client to confirm" })).toBeInTheDocument();
    await waitFor(async () => expect((await backend.market.getBooking("booking-zoe-rohan")).status).toBe("completion_pending"));
  });

  it("hides another person's booking", async () => {
    await renderAt("/bookings/booking-zoe-rohan", "demo-client-aarav");
    expect(await screen.findByText("Booking not found")).toBeInTheDocument();
  });

  it("keeps contacts hidden until the booking is confirmed", async () => {
    const backend = createDemoBackend({ store: createMemoryStore(), clock: () => new Date("2026-11-23T10:00:00Z") });
    await backend.auth.signInAsDemoUser!("demo-client-zoe");
    const bookingId = await backend.market.respondToProposal("conv-zoe-rhea", "prop-zr-3", 3, "accept");
    const pending = await backend.market.getBooking(bookingId!);
    expect(pending.status).toBe("awaiting_payment");
    expect(pending.contact).toBeNull();
    await backend.market.confirmBookingWithoutPayment(bookingId!);
    expect((await backend.market.getBooking(bookingId!)).contact).toMatchObject({ email: "rhea@demo.cultgig.local" });
  });
});

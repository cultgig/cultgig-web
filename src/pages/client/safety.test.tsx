import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { resolveRoute } from "@/app/routes";
import { ArtistSignals } from "@/components/marketplace/ArtistSignals";
import { TooltipProvider } from "@/components/ui/tooltip";
import { artistSignals, DIVERSION_WARNING } from "@/domain/safety";
import { createQueryClient } from "@/lib/queryClient";
import { RouterProvider, useRouter } from "@/lib/router";
import { createDemoBackend } from "@/services/backend/demoBackend";
import type { BookingDetails } from "@/services/backend/types";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";
import type { ChatMessage } from "@/types/marketplace";

const flags = vi.hoisted(() => ({ canPayOnline: true }));
vi.mock("@/config/env", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/config/env")>();
  return { ...original, get canPayOnline() { return flags.canPayOnline; } };
});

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

async function open(path: string, setup?: (backend: Backend) => void) {
  window.history.pushState(null, "", path);
  const backend: Backend = createDemoBackend({ store: createMemoryStore() });
  await backend.auth.signInAsDemoUser!("demo-client-zoe");
  setup?.(backend);
  render(
    <RouterProvider>
      <MarketplaceProvider backend={backend}>
        <QueryClientProvider client={createQueryClient()}>
          <TooltipProvider><Routes /></TooltipProvider>
        </QueryClientProvider>
      </MarketplaceProvider>
    </RouterProvider>,
  );
  return backend;
}

configure({ asyncUtilTimeout: 5_000 });
vi.setConfig({ testTimeout: 20_000 });
beforeEach(() => {
  flags.canPayOnline = true;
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

describe("artist signals", () => {
  const now = new Date("2026-12-06T00:00:00.000Z");
  it("states each fact plainly and only when it is true", () => {
    expect(artistSignals({ completedBookings: 0, medianReplyMinutes: 30, publishedAt: "2026-01-01T00:00:00.000Z", now }).map((s) => s.id)).toEqual(["new"]);
    expect(artistSignals({ completedBookings: 4, medianReplyMinutes: 3_000, publishedAt: "2026-01-01T00:00:00.000Z", now }).map((s) => s.id)).toEqual(["slow"]);
    expect(artistSignals({ completedBookings: 4, medianReplyMinutes: null, publishedAt: "2026-11-20T00:00:00.000Z", now }).map((s) => s.id)).toEqual(["recent"]);
    expect(artistSignals({ completedBookings: 4, medianReplyMinutes: 60, publishedAt: null, now })).toEqual([]);
  });

  it("never words a signal as a warning", () => {
    const all = artistSignals({ completedBookings: 0, medianReplyMinutes: 5_000, publishedAt: "2026-12-01T00:00:00.000Z", now });
    expect(all).toHaveLength(3);
    for (const signal of all) expect(signal.label).not.toMatch(/warning|risk|scam|beware|careful|suspicious|unreliable|fake/i);
  });

  it("renders as a quiet list, or nothing", () => {
    const { container, rerender } = render(<ArtistSignals signals={[{ id: "new", label: "No completed bookings on Cultgig yet" }]} />);
    expect(screen.getByRole("list", { name: "Good to know" })).toHaveTextContent("No completed bookings on Cultgig yet");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    rerender(<ArtistSignals signals={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("payment-diversion warning", () => {
  const message = (over: Partial<ChatMessage>): ChatMessage => ({
    id: "m1", conversationId: "conv-zoe-rhea", senderUserId: "demo-artist-rhea", senderRole: "artist", senderName: "Rhea Kapoor",
    body: "[Contact and payment details are hidden until booking confirmation]", flags: { masked: true, reason: ["payment_diversion"] },
    kind: "user", proposalId: null, createdAt: new Date().toISOString(), ...over,
  });

  it("shows the client a neutral warning on a flagged message, without accusing the artist", async () => {
    await open("/messages/conv-zoe-rhea", (backend) => {
      vi.spyOn(backend.market, "getMessages").mockResolvedValue({ items: [message({}), message({ id: "m2", body: "See you then", flags: { masked: false, reason: [] } })], nextCursor: null } as never);
    });
    const warnings = await screen.findAllByTestId("diversion-warning");
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toHaveTextContent(DIVERSION_WARNING);
    expect(warnings[0]!.textContent).not.toMatch(/scam|fraud|cheat|trying to|attempt|lying|dishonest/i);
    expect(within(warnings[0]!).getByRole("link", { name: /Staying safe on Cultgig/ })).toHaveAttribute("href", "/safety");
  });

  it("is not shown on an ordinary thread", async () => {
    await open("/messages/conv-zoe-rhea", (backend) => {
      vi.spyOn(backend.market, "getMessages").mockResolvedValue({ items: [message({ flags: { masked: false, reason: [] } })], nextCursor: null } as never);
    });
    await screen.findByText(/hidden until booking confirmation/);
    expect(screen.queryByTestId("diversion-warning")).not.toBeInTheDocument();
  });
});

describe("the first-booking explainer", () => {
  async function checkout(show: boolean) {
    const backend = await open("/checkout/booking-zoe-rohan", (b) => {
      void (async () => {
        const real = await b.market.getBooking("booking-zoe-rohan");
        vi.spyOn(b.market, "getBooking").mockResolvedValue({
          ...real, status: "awaiting_payment", paymentStatus: "pending", paymentDueAt: new Date(Date.now() + 30 * 3_600_000).toISOString(),
          money: { agreedPaise: 200_000, feePaise: 10_000, netPaise: 210_000 },
        } as BookingDetails);
      })();
      vi.spyOn(b.market, "getFirstBookingGuide").mockResolvedValue({ show });
    });
    return backend;
  }

  it("covers the four things, links /safety, and holds the pay button until it is dismissed", async () => {
    const backend = await checkout(true);
    const dismiss = vi.spyOn(backend.market, "dismissFirstBookingGuide").mockResolvedValue({ show: false });
    const guide = await screen.findByRole("region", { name: /Before you pay for the first time/ });
    for (const heading of ["What Cultgig holds", "When the artist is paid", "If the artist doesn't show", "If you cancel"]) {
      expect(within(guide).getByText(heading)).toBeInTheDocument();
    }
    expect(guide).toHaveTextContent(/7 or more days/);
    expect(within(guide).getByRole("link", { name: /Read how to stay safe/ })).toHaveAttribute("href", "/safety");
    expect(screen.getByRole("button", { name: /Pay ₹2,100/ })).toBeDisabled();

    fireEvent.click(within(guide).getByRole("button", { name: /Got it/ }));
    await waitFor(() => expect(screen.queryByRole("region", { name: /Before you pay/ })).not.toBeInTheDocument());
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /Pay ₹2,100/ })).toBeEnabled();
  });

  it("doesn't come back once the server says it was dismissed, and checkout always links /safety", async () => {
    await checkout(false);
    await screen.findByRole("button", { name: /Pay ₹2,100/ });
    expect(screen.queryByRole("region", { name: /Before you pay/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "how to stay safe" })).toHaveAttribute("href", "/safety");
    expect(screen.getByRole("button", { name: /Pay ₹2,100/ })).toBeEnabled();
  });

  it("is stored per person by the demo backend too", async () => {
    const backend = createDemoBackend({ store: createMemoryStore() });
    await backend.auth.signInAsDemoUser!("demo-client-zoe");
    expect(await backend.market.getFirstBookingGuide()).toEqual({ show: true });
    await backend.market.dismissFirstBookingGuide();
    expect(await backend.market.getFirstBookingGuide()).toEqual({ show: false });
  });
});

describe("reporting and the safety page", () => {
  it("offers to report a booking from its page", async () => {
    await open("/bookings/booking-zoe-rohan");
    expect(await screen.findByRole("button", { name: /Report this booking/ })).toBeInTheDocument();
  });

  it("teaches clients the four basics and links the refund policy", async () => {
    await open("/safety");
    expect(await screen.findByRole("heading", { name: "Never pay outside Cultgig" })).toBeInTheDocument();
    for (const name of ["Never share OTPs or card details with an artist", "How to spot a fake profile", "How to report", "How your payment is protected"]) {
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("link", { name: "refund policy" })).toHaveAttribute("href", "/refund-policy");
  });
});

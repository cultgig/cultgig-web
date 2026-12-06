import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { resolveRoute } from "@/app/routes";
import { InquiryDialog } from "@/components/marketplace/InquiryDialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { computeBookingFees } from "@/domain/fees";
import type { ClientInquiry } from "@/domain/inquiries";
import { formatPaise } from "@/domain/money";
import { createQueryClient } from "@/lib/queryClient";
import { RouterProvider, useRouter } from "@/lib/router";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";
import { addDays, todayDateOnly } from "@/utils/format";

vi.mock("@/components/shared/primitives", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/shared/primitives")>()),
  DatePicker: ({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) => (
    <input id={id} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));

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

async function open(path: string, setup?: (backend: Backend) => void, element?: (backend: Backend) => React.ReactNode) {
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
            {element ? element(backend) : <Routes />}
          </TooltipProvider>
        </QueryClientProvider>
      </MarketplaceProvider>
    </RouterProvider>,
  );
  return backend;
}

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

const inquiryRow = (over: Partial<ClientInquiry> = {}): ClientInquiry => ({
  id: "i1", conversationId: "conv-i1", status: "open", eventTitle: "Mehendi for 40", eventDate: "2027-01-10", city: "Pune",
  createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
  artist: { id: "p9", slug: "zarina", displayName: "Zarina", city: "Pune", primaryCategory: "mehendi-artists", specialtyChips: [], coverPublicId: "", avatarPublicId: "", fromPricePaise: null, ratingAvg: 0, ratingCount: 0, responseLabel: "" },
  ...over,
});

describe("the client's inbox", () => {
  it("shows requests, offers and gig applications in tabs with a next action on every row", async () => {
    const user = userEvent.setup();
    await open("/client/applications", (b) => {
      vi.spyOn(b.market, "listMyInquiries").mockResolvedValue([inquiryRow(), inquiryRow({ id: "i2", conversationId: "conv-i2", status: "declined", eventTitle: "Henna night" })] as never);
      vi.spyOn(b.market, "listMyBookings").mockResolvedValue({ items: [], nextCursor: null, counts: {} });
    });
    expect(await screen.findByText(/Waiting for Zarina to reply/)).toBeVisible();
    // The seeded conversation with an offer from Rhea is waiting on Zoe.
    expect(await screen.findByText(/Respond to Rhea Kapoor's offer/)).toBeVisible();
    expect(screen.getByRole("tab", { name: /Awaiting you/ })).toBeVisible();

    await user.click(screen.getByRole("tab", { name: /Closed/ }));
    expect(screen.getAllByText(/Henna night/)[0]).toBeVisible();
    expect(screen.queryByText(/Waiting for Zarina to reply/)).toBeNull();
    await user.click(screen.getByRole("tab", { name: /Accepted/ }));
    expect(screen.getByText("No accepted offers yet")).toBeVisible();
  });

  it("has a retryable error state", async () => {
    const user = userEvent.setup();
    let calls = 0;
    await open("/client/applications", (b) => {
      vi.spyOn(b.market, "listMyBookings").mockResolvedValue({ items: [], nextCursor: null, counts: {} });
      vi.spyOn(b.market, "listMyInquiries").mockImplementation((async () => {
        calls += 1;
        if (calls <= 2) throw new Error("offline");
        return [];
      }) as never);
    });
    await user.click(await screen.findByRole("button", { name: /try again/i }));
    expect(await screen.findByRole("tab", { name: /All/ })).toBeVisible();
  });
});

describe("a client answering an offer", () => {
  it("sees what they pay and never the artist's commission, with a countdown chip", async () => {
    await open("/messages/conv-zoe-rhea");
    // Every version carries its own fee box; the newest comes first.
    const box = (await screen.findAllByTestId("client-fee-box"))[0];
    const fees = computeBookingFees(2_350_000);
    expect(box).toHaveTextContent(`Artist's price ${formatPaise(fees.agreedPaise)}`);
    expect(box).toHaveTextContent(`Cultgig service fee ${formatPaise(fees.clientFeePaise)}`);
    expect(box).toHaveTextContent(`You pay ${formatPaise(fees.clientTotalPaise)}`);
    expect(document.body.textContent).not.toMatch(/commission/i);
    expect(screen.getAllByText(/Expires (in|soon)/).length).toBeGreaterThan(0);
  });

  it("confirms the total, date, cancellation terms and 48-hour window, then goes to checkout", async () => {
    const user = userEvent.setup();
    const backend = await open("/messages/conv-zoe-rhea");
    const respond = vi.spyOn(backend.market, "respondToProposal").mockResolvedValue("booking-9");
    await user.click(await screen.findByRole("button", { name: /Accept v3/ }));
    const dialog = await screen.findByRole("alertdialog");
    const fees = computeBookingFees(2_350_000);
    expect(dialog).toHaveTextContent(formatPaise(fees.clientTotalPaise));
    expect(dialog).toHaveTextContent(/Cancellation:/);
    expect(dialog).toHaveTextContent("Payment is due within 48 hours");
    await user.click(within(dialog).getByRole("button", { name: "Accept and go to checkout" }));
    await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("/checkout/booking-9"));
    expect(respond).toHaveBeenCalledWith("conv-zoe-rhea", "prop-zr-3", 3, "accept", undefined);
  });

  it("declines with a reason that travels with the call", async () => {
    const user = userEvent.setup();
    const backend = await open("/messages/conv-zoe-rhea");
    const respond = vi.spyOn(backend.market, "respondToProposal").mockResolvedValue(null);
    await user.click(await screen.findByRole("button", { name: "Decline" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByRole("textbox"), "Over my budget");
    await user.click(within(dialog).getByRole("button", { name: "Decline offer" }));
    await waitFor(() => expect(respond).toHaveBeenCalledWith("conv-zoe-rhea", "prop-zr-3", 3, "reject", "Over my budget"));
  });
});

describe("requesting a quote from the sheet", () => {
  const artist = { id: "p9", slug: "zarina", displayName: "Zarina", city: "Pune" };

  async function openSheet(setup?: (b: Backend) => void) {
    const user = userEvent.setup();
    const backend = await open("/explore", setup, () => <InquiryDialog artist={artist} mode="quote" trigger={<button type="button">Ask Zarina</button>} />);
    await user.click(screen.getByRole("button", { name: "Ask Zarina" }));
    return { user, backend, sheet: await screen.findByRole("dialog", { name: "Request a quote from Zarina" }) };
  }
  async function fill(user: ReturnType<typeof userEvent.setup>, sheet: HTMLElement, message = "Are you free for our mehendi night?") {
    await user.type(within(sheet).getByLabelText(/Event title/), "Mehendi night");
    await user.click(within(sheet).getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Wedding" }));
    fireEvent.change(within(sheet).getByLabelText(/^Date/), { target: { value: addDays(todayDateOnly(), 20) } });
    await user.type(within(sheet).getByLabelText(/^Message/), message);
  }

  it("refuses a date the artist can't do, before anything is sent", async () => {
    const { user, sheet, backend } = await openSheet((b) => {
      vi.spyOn(b.market, "getPublicAvailability").mockResolvedValue({ dates: [{ date: addDays(todayDateOnly(), 20), available: false }] });
    });
    const create = vi.spyOn(backend.market, "createInquiry");
    await fill(user, sheet);
    expect(await within(sheet).findAllByText(/isn't available on this date/)).not.toHaveLength(0);
    expect(within(sheet).getByRole("button", { name: "Request quote" })).toBeDisabled();
    expect(create).not.toHaveBeenCalled();
  });

  it("warns inline when the message holds contact details, then sends with a budget range and shows the confirmation", async () => {
    const { user, sheet, backend } = await openSheet((b) => {
      vi.spyOn(b.market, "getPublicAvailability").mockResolvedValue({ dates: [{ date: addDays(todayDateOnly(), 20), available: true }] });
    });
    const create = vi.spyOn(backend.market, "createInquiry").mockResolvedValue("conv-77");
    await fill(user, sheet, "Call me on 9876543210 about the mehendi");
    expect(within(sheet).getByText(/hidden until your booking is confirmed/)).toBeVisible();
    await user.type(within(sheet).getByLabelText(/Budget from/), "10000");
    await user.type(within(sheet).getByLabelText(/Budget up to/), "20000");
    await user.click(within(sheet).getByRole("button", { name: "Request quote" }));
    expect(await screen.findByText("Request sent — most artists reply within a day.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Open the conversation" })).toHaveAttribute("href", "/messages/conv-77");
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      artistProfileId: "p9",
      inquiry: expect.objectContaining({ budgetMinInr: 10000, estimatedBudgetInr: 20000 }),
    }));
  });

  it("rejects a budget range that runs backwards", async () => {
    const { user, sheet, backend } = await openSheet();
    const create = vi.spyOn(backend.market, "createInquiry");
    await fill(user, sheet);
    await user.type(within(sheet).getByLabelText(/Budget from/), "30000");
    await user.type(within(sheet).getByLabelText(/Budget up to/), "20000");
    await user.click(within(sheet).getByRole("button", { name: "Request quote" }));
    expect(await within(sheet).findByText("The highest budget can't be below the lowest.")).toBeVisible();
    expect(create).not.toHaveBeenCalled();
  });
});

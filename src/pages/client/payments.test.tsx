import { act, cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { resolveRoute } from "@/app/routes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UNCONFIRMED_MESSAGE, type RazorpayOptions } from "@/features/payments/useRazorpayCheckout";
import { createQueryClient } from "@/lib/queryClient";
import { RouterProvider, useRouter } from "@/lib/router";
import { createDemoBackend } from "@/services/backend/demoBackend";
import type { BookingDetails, PaymentReceipt } from "@/services/backend/types";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";

const flags = vi.hoisted(() => ({ canPayOnline: true }));
vi.mock("@/config/env", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/config/env")>();
  return { ...original, get canPayOnline() { return flags.canPayOnline; } };
});

const HOUR = 3_600_000;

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

/** The demo's confirmed booking, made to look like one that is waiting for money. */
async function awaiting(backend: Backend, over: Partial<BookingDetails> = {}) {
  vi.spyOn(backend.market, "getFirstBookingGuide").mockResolvedValue({ show: false });
  const real = await backend.market.getBooking("booking-zoe-rohan");
  const booking: BookingDetails = {
    ...real,
    status: "awaiting_payment",
    paymentStatus: "pending",
    paymentDueAt: new Date(Date.now() + 30 * HOUR).toISOString(),
    money: { agreedPaise: 200_000, feePaise: 10_000, netPaise: 210_000 },
    ...over,
  };
  vi.spyOn(backend.market, "getBooking").mockResolvedValue(booking);
  return booking;
}

const receipt = (over: Partial<PaymentReceipt> = {}): PaymentReceipt => ({
  receiptNumber: "CG-202612-ABCD1234",
  bookingId: "booking-zoe-rohan",
  paidAt: "2026-12-05T10:00:00.000Z",
  clientName: "Zoe Fernandes",
  artistName: "Rohan Mehta",
  eventTitle: "Sangeet night",
  eventDate: "2027-01-10",
  city: "Mumbai",
  agreedPaise: 200_000,
  serviceFeePaise: 10_000,
  totalPaise: 210_000,
  razorpayPaymentId: "pay_123",
  refunds: [],
  ...over,
});

configure({ asyncUtilTimeout: 5_000 });
vi.setConfig({ testTimeout: 20_000 });
beforeEach(() => {
  flags.canPayOnline = true;
  window.scrollTo = () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete window.Razorpay;
});

describe("checkout", () => {
  it("summarises the order from the stored amounts and links the refund policy", async () => {
    await open("/checkout/booking-zoe-rohan", (backend) => { void awaiting(backend); });

    expect(await screen.findByRole("heading", { name: "Order summary" })).toBeInTheDocument();
    const summary = screen.getByRole("region", { name: "Order summary" });
    for (const text of ["Artist", "Service", "Event date", "City", "Agreed amount", "Cultgig service fee", "Total"]) {
      expect(summary).toHaveTextContent(text);
    }
    expect(summary).toHaveTextContent("₹2,000");
    expect(summary).toHaveTextContent("₹100");
    expect(summary).toHaveTextContent("₹2,100");
    expect(screen.getByRole("link", { name: "Refund policy" })).toHaveAttribute("href", "/refund-policy");
    expect(screen.queryByText(/isn't available yet/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pay ₹2,100/ })).toBeEnabled();
  });

  it("shows one honest banner, and no pay button, while checkout is off", async () => {
    flags.canPayOnline = false;
    await open("/checkout/booking-zoe-rohan", (backend) => { void awaiting(backend); });

    expect(await screen.findByText("Checkout is switched off right now")).toBeInTheDocument();
    expect(screen.getAllByText(/switched off/i)).toHaveLength(1);
    expect(screen.getByRole("button", { name: /Pay ₹2,100/ })).toBeDisabled();
  });

  it("explains a closed window and offers a fresh offer from the artist", async () => {
    await open("/checkout/booking-zoe-rohan", (backend) => {
      void awaiting(backend, { paymentDueAt: new Date(Date.now() - HOUR).toISOString() });
    });

    expect(await screen.findByText("The payment window has closed")).toBeInTheDocument();
    expect(screen.getByText(/has been released/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ask the artist for a fresh offer" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pay ₹/ })).not.toBeInTheDocument();
  });

  it("blocks the page while Razorpay is open, then offers retry and pay-later with the time left after a decline", async () => {
    const opened: RazorpayOptions[] = [];
    const declined: Array<(response: { error?: { description?: string } }) => void> = [];
    window.Razorpay = class {
      constructor(options: RazorpayOptions) { opened.push(options); }
      open() {}
      on(_event: "payment.failed", callback: (response: { error?: { description?: string } }) => void) { declined.push(callback); }
    };
    const backend = await open("/checkout/booking-zoe-rohan", (b) => { void awaiting(b); });
    const create = vi.spyOn(backend.market, "createPaymentOrder")
      .mockResolvedValue({ orderId: "order_1", amountPaise: 210_000, currency: "INR", keyId: "rzp_test_x" });

    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹2,100/ }));
    expect(await screen.findByText(/Do not close this window/, { selector: "p.sr-only, p:not(.type-h3)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Pay ₹2,100|Preparing/ })).toBeDisabled();

    act(() => declined[0]!({ error: { description: "Your card was declined." } }));
    act(() => opened[0]!.modal.ondismiss());

    const message = await screen.findByText("Your card was declined.");
    await waitFor(() => expect(message).toHaveFocus());
    expect(screen.getByRole("link", { name: "Pay later" })).toHaveAttribute("href", "/bookings/booking-zoe-rohan");
    expect(screen.getAllByText(/Pay within \d+h/, { selector: "span" }).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
    expect(create).toHaveBeenNthCalledWith(2, "booking-zoe-rohan");
  });

  it("says the payment is being confirmed, never that it failed, when the minute runs out", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const opened: RazorpayOptions[] = [];
    window.Razorpay = class {
      constructor(options: RazorpayOptions) { opened.push(options); }
      open() {}
      on() {}
    };
    const backend = await open("/checkout/booking-zoe-rohan", (b) => { void awaiting(b); });
    vi.spyOn(backend.market, "createPaymentOrder")
      .mockResolvedValue({ orderId: "order_1", amountPaise: 210_000, currency: "INR", keyId: "rzp_test_x" });
    vi.spyOn(backend.market, "verifyPayment")
      .mockResolvedValue({ bookingId: "booking-zoe-rohan", bookingStatus: "awaiting_payment", paymentStatus: "pending" });

    fireEvent.click(await screen.findByRole("button", { name: /Pay ₹2,100/ }));
    await waitFor(() => expect(opened).toHaveLength(1));
    act(() => opened[0]!.handler({ razorpay_order_id: "order_1", razorpay_payment_id: "pay_1", razorpay_signature: "sig" }));
    expect((await screen.findAllByText("Confirming your payment…")).length).toBeGreaterThan(0);

    await act(() => vi.advanceTimersByTimeAsync(62_000));
    const message = await screen.findByText(UNCONFIRMED_MESSAGE);
    expect(message).toHaveFocus();
    expect(screen.queryByText(/fail|didn't go through/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pay ₹|Try again/ })).not.toBeInTheDocument();
  });
});

describe("the payments page", () => {
  it("lists agreed amount, fee and total for each booking, without the old false banner", async () => {
    await open("/client/payments");

    expect(await screen.findByRole("columnheader", { name: "Service fee" })).toBeInTheDocument();
    for (const name of ["Agreed", "Total", "Payment", "Paid on"]) expect(screen.getByRole("columnheader", { name: name })).toBeInTheDocument();
    expect(screen.queryByText(/No payments have been processed/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Download receipt/ })).not.toBeInTheDocument();
  });
});

describe("the receipt page", () => {
  it("shows every receipt field, the refund history, and the GST placeholder without claiming to be a tax invoice", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    await open("/client/payments/booking-zoe-rohan/receipt", (backend) => {
      vi.spyOn(backend.market, "getPaymentReceipt").mockResolvedValue(receipt({
        refunds: [{ amountPaise: 50_000, status: "processed", reason: "Cancelled by the artist.", at: "2026-12-06T09:00:00.000Z" }],
      }));
    });

    expect(await screen.findByRole("heading", { name: "Payment receipt" })).toBeInTheDocument();
    for (const text of ["CG-202612-ABCD1234", "Zoe Fernandes", "Rohan Mehta", "Sangeet night", "pay_123", "₹2,000", "₹100", "₹2,100", "Cancelled by the artist.", "₹500"]) {
      expect(screen.getAllByText(new RegExp(text.replace(/[₹.]/g, "\\$&"))).length).toBeGreaterThan(0);
    }
    expect(screen.getByText(/still to be confirmed/)).toBeInTheDocument();
    expect(screen.getByText(/not a tax invoice/i)).toBeInTheDocument();
    expect(document.querySelector('[data-placeholder="gstin"]')).toHaveTextContent("[GSTIN to be added once our CA confirms it]");
    expect(screen.queryByText(/\b\d{2}[A-Z]{5}\d{4}[A-Z]\dZ\d\b/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Print or save as PDF/ }));
    expect(print).toHaveBeenCalledTimes(1);
  });

  it("shows an error with a retry when the receipt can't be loaded", async () => {
    let calls = 0;
    await open("/client/payments/booking-zoe-rohan/receipt", (backend) => {
      vi.spyOn(backend.market, "getPaymentReceipt").mockImplementation(async () => {
        calls += 1;
        if (calls < 2) throw new Error("offline");
        return receipt();
      });
    });
    const retry = await screen.findByRole("button", { name: /try again|retry/i });
    fireEvent.click(retry);
    expect(await screen.findByRole("heading", { name: "Payment receipt" })).toBeInTheDocument();
  });
});

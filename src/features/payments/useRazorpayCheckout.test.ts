import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BookingDetails } from "@/services/backend/types";
import { POLL_EVERY_MS, POLL_FOR_MS, useRazorpayCheckout, type RazorpayOptions } from "./useRazorpayCheckout";

let opened: RazorpayOptions[] = [];

function setup(bookings: Partial<BookingDetails>[]) {
  let read = 0;
  const api = {
    createPaymentOrder: vi.fn(async () => ({ orderId: "order_1", amountPaise: 210_000, currency: "INR" as const, keyId: "rzp_test_x" })),
    verifyPayment: vi.fn(async () => ({ bookingId: "b1", bookingStatus: "awaiting_payment" as const, paymentStatus: "pending" as const })),
    getBooking: vi.fn(async () => bookings[Math.min(read++, bookings.length - 1)] as BookingDetails),
  };
  const onSettled = vi.fn();
  const hook = renderHook(() => useRazorpayCheckout({
    bookingId: "b1",
    api,
    prefill: { email: "client@example.test" },
    description: "Booking",
    onSettled,
  }));
  return { api, onSettled, hook };
}

const succeed = () => opened[0]!.handler({ razorpay_order_id: "order_1", razorpay_payment_id: "pay_1", razorpay_signature: "sig" });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  opened = [];
  window.Razorpay = class {
    constructor(options: RazorpayOptions) { opened.push(options); }
    open() {}
    on() {}
  };
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete window.Razorpay;
});

describe("useRazorpayCheckout", () => {
  it("opens with the server's order and key, then waits for the booking to confirm", async () => {
    const { api, onSettled, hook } = setup([
      { status: "awaiting_payment", paymentStatus: "pending" },
      { status: "confirmed", paymentStatus: "paid" },
    ]);
    await act(() => hook.result.current.pay());
    expect(opened[0]).toMatchObject({ key: "rzp_test_x", order_id: "order_1", amount: 210_000, prefill: { email: "client@example.test" } });

    act(succeed);
    expect(hook.result.current.message).toBe("Confirming your payment…");
    expect(api.verifyPayment).toHaveBeenCalledWith({ orderId: "order_1", paymentId: "pay_1", signature: "sig" });

    await wait(POLL_EVERY_MS);
    expect(hook.result.current.phase).toBe("confirming");
    await wait(POLL_EVERY_MS);
    expect(hook.result.current.phase).toBe("confirmed");
    expect(onSettled).toHaveBeenCalledTimes(1);
  });

  it("stops after a minute without claiming success", async () => {
    const { api, hook } = setup([{ status: "awaiting_payment", paymentStatus: "pending" }]);
    await act(() => hook.result.current.pay());
    act(succeed);
    await wait(POLL_FOR_MS + POLL_EVERY_MS);

    expect(api.getBooking).toHaveBeenCalledTimes(POLL_FOR_MS / POLL_EVERY_MS);
    expect(hook.result.current.phase).toBe("unconfirmed");
    expect(hook.result.current.canRetry).toBe(false);
  });

  it("says so when the booking was cancelled and the money is going back", async () => {
    const { hook } = setup([{ status: "cancelled", paymentStatus: "refund_pending" }]);
    await act(() => hook.result.current.pay());
    act(succeed);
    await wait(POLL_EVERY_MS);

    expect(hook.result.current.phase).toBe("refunding");
  });

  it("offers a retry when Checkout is closed", async () => {
    const { api, hook } = setup([]);
    await act(() => hook.result.current.pay());
    act(() => opened[0]!.modal.ondismiss());

    expect(hook.result.current.canRetry).toBe(true);
    expect(api.getBooking).not.toHaveBeenCalled();
    await act(() => hook.result.current.pay());
    expect(opened).toHaveLength(2);
  });
});

import { useCallback, useEffect, useRef, useState } from "react";
import { toUserMessage } from "@/domain/errors";
import type { MarketplaceApi } from "@/services/backend/types";

const SCRIPT_SRC = "https://checkout.razorpay.com/v1/checkout.js";
export const POLL_EVERY_MS = 2_000;
export const POLL_FOR_MS = 60_000;
export const UNCONFIRMED_MESSAGE = "Your payment is being confirmed — we'll email you within a few minutes.";

interface CheckoutResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill: { email: string; name?: string };
  handler(response: CheckoutResponse): void;
  modal: { ondismiss(): void };
}

interface RazorpayInstance {
  open(): void;
  on(event: "payment.failed", callback: (response: { error?: { description?: string } }) => void): void;
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayOptions) => RazorpayInstance;
  }
}

let scriptPromise: Promise<void> | null = null;

/** Fetched only when someone actually pays. */
function loadCheckoutScript(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      script.remove();
      reject(new Error("Razorpay Checkout couldn't load. Check your connection and try again."));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export type CheckoutPhase =
  | "idle"
  | "starting"
  | "open"
  | "confirming"
  | "confirmed"
  /** The money arrived too late for the booking and is going back. */
  | "refunding"
  | "dismissed"
  /** Paid in Checkout, but no confirmation yet. */
  | "unconfirmed"
  | "error";

/**
 * Pay for a booking with Razorpay Checkout. The server decides the amount and creates the order;
 * a webhook confirms the booking. This hook only reads the result and never marks anything paid.
 */
export function useRazorpayCheckout(options: {
  bookingId: string;
  api: Pick<MarketplaceApi, "createPaymentOrder" | "verifyPayment" | "getBooking">;
  prefill: { email: string; name?: string };
  description: string;
  /** Called once the booking has moved on, so other data can be reloaded. */
  onSettled?: () => void;
}) {
  const [state, setState] = useState<{ phase: CheckoutPhase; message: string; failure: string }>({ phase: "idle", message: "", failure: "" });
  const latest = useRef(options);
  latest.current = options;
  const mounted = useRef(true);
  const inFlight = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  /** `failure` is Razorpay's own reason for the last declined attempt; it outlives the modal. */
  const show = useCallback((phase: CheckoutPhase, message = "", failure = "") => {
    if (mounted.current) setState({ phase, message, failure });
  }, []);

  const waitForConfirmation = useCallback(async () => {
    show("confirming", "Confirming your payment…");
    for (let waited = 0; waited < POLL_FOR_MS; waited += POLL_EVERY_MS) {
      await new Promise((resolve) => setTimeout(resolve, POLL_EVERY_MS));
      if (!mounted.current) return;
      const booking = await latest.current.api.getBooking(latest.current.bookingId).catch(() => null);
      if (!booking) continue;
      const returning = booking.paymentStatus === "refund_pending" || booking.paymentStatus === "refunded";
      if (returning || booking.status === "cancelled") {
        show("refunding", "This booking couldn't be confirmed. Any money taken is being refunded.");
        latest.current.onSettled?.();
        return;
      }
      if (booking.status !== "awaiting_payment") {
        show("confirmed", "Payment received. Your booking is confirmed.");
        latest.current.onSettled?.();
        return;
      }
    }
    // Never "failed": the payment can still land after the minute is up.
    show("unconfirmed", UNCONFIRMED_MESSAGE);
  }, [show]);

  const pay = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    show("starting");
    try {
      const { api, bookingId, prefill, description } = latest.current;
      const [order] = await Promise.all([api.createPaymentOrder(bookingId), loadCheckoutScript()]);
      if (!window.Razorpay) throw new Error("Razorpay Checkout couldn't start. Please try again.");
      let paid = false;
      let failure = "";
      const checkout = new window.Razorpay({
        key: order.keyId,
        amount: order.amountPaise,
        currency: order.currency,
        name: "Cultgig",
        description,
        order_id: order.orderId,
        prefill,
        handler: (response) => {
          paid = true;
          // A courtesy check only: whatever it says, the booking itself is the answer.
          void api.verifyPayment({
            orderId: order.orderId,
            paymentId: response.razorpay_payment_id,
            signature: response.razorpay_signature,
          }).catch(() => undefined);
          void waitForConfirmation().finally(() => { inFlight.current = false; });
        },
        modal: {
          ondismiss: () => {
            if (paid) return;
            inFlight.current = false;
            show("dismissed", failure || "Payment wasn't completed. You can try again.", failure);
          },
        },
      });
      // Checkout stays open after a failed attempt, so the person can try another way.
      checkout.on("payment.failed", (response) => {
        failure = response.error?.description || "That payment didn't go through.";
        show("open", failure, failure);
      });
      show("open");
      checkout.open();
    } catch (error) {
      inFlight.current = false;
      show("error", error instanceof Error && error.name !== "DomainError" ? error.message : toUserMessage(error));
    }
  }, [show, waitForConfirmation]);

  const { phase, message, failure } = state;
  return {
    phase,
    message,
    /** Razorpay's reason when the last attempt was declined, otherwise empty. */
    failure,
    pay,
    busy: phase === "starting" || phase === "open" || phase === "confirming",
    canRetry: phase === "dismissed" || phase === "error",
  };
}

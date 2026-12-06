import { useEffect, useRef, useState } from "react";
import { CheckCircle, Clock, LockSimple, WarningCircle, XCircle } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { ListSkeleton, NotFoundState } from "@/components/shared/states";
import { FirstBookingGuide } from "@/features/payments/FirstBookingGuide";
import { ExpiryChip } from "@/components/marketplace/ExpiryChip";
import { canPayOnline } from "@/config/env";
import { CANCELLATION_SUMMARY } from "@/domain/cancellation";
import { formatPaise } from "@/domain/money";
import { useRazorpayCheckout } from "@/features/payments/useRazorpayCheckout";
import { useOnline } from "@/hooks/useOnline";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link, navigateTo } from "@/lib/router";
import type { BookingDetails } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate } from "@/utils/format";

const RESULT_PHASES = new Set(["confirmed", "unconfirmed", "refunding", "dismissed", "error"]);
const ROUTE_AFTER_CONFIRMED_MS = 3_000;

function Row({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className={strong ? "flex justify-between gap-4 border-t border-line pt-2 type-h4" : "flex justify-between gap-4"}>
      <dt className={strong ? undefined : "text-ink-secondary"}>{label}</dt>
      <dd className="text-right tabular-nums">{children}</dd>
    </div>
  );
}

function Checkout({ booking, onSettled }: { booking: BookingDetails; onSettled: () => void }) {
  const online = useOnline();
  const { backend, viewer } = useMarketplace();
  const checkout = useRazorpayCheckout({
    bookingId: booking.id,
    api: backend.market,
    prefill: { email: viewer?.email ?? "", name: viewer?.displayName },
    description: `Booking: ${booking.title}`,
    onSettled,
  });
  const result = useRef<HTMLParagraphElement>(null);
  const [showGuide, setShowGuide] = useState(false);
  useEffect(() => {
    if (booking.status !== "awaiting_payment") return;
    let active = true;
    // If this can't be read, don't get in the way of paying.
    backend.market.getFirstBookingGuide().then((state) => { if (active) setShowGuide(state.show); }, () => undefined);
    return () => { active = false; };
  }, [backend, booking.status]);
  const dismissGuide = () => {
    setShowGuide(false);
    void backend.market.dismissFirstBookingGuide().catch(() => undefined);
  };
  const { agreedPaise, feePaise, netPaise } = booking.money;
  const { phase } = checkout;

  const dueMs = booking.paymentDueAt ? Date.parse(booking.paymentDueAt) : null;
  const windowClosed = dueMs !== null && dueMs <= Date.now() && (booking.status === "awaiting_payment" || booking.status === "cancelled");
  const payable = booking.status === "awaiting_payment" && !windowClosed && phase !== "unconfirmed" && phase !== "confirmed" && phase !== "refunding";
  const inProgress = phase === "starting" || phase === "open" || phase === "confirming";
  const alreadyPaid = booking.status !== "awaiting_payment" && !windowClosed && phase === "idle";

  // Move focus to the outcome so a screen reader reads it and the next step is a Tab away.
  useEffect(() => {
    if (RESULT_PHASES.has(phase)) result.current?.focus();
  }, [phase]);

  // Closing the tab mid-payment is the one thing that can leave a person unsure what happened.
  useEffect(() => {
    if (!inProgress) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [inProgress]);

  useEffect(() => {
    if (phase !== "confirmed") return;
    const timer = setTimeout(() => navigateTo(`/bookings/${booking.id}`), ROUTE_AFTER_CONFIRMED_MS);
    return () => clearTimeout(timer);
  }, [phase, booking.id]);

  const askArtistTo = booking.conversationId ? `/messages/${booking.conversationId}` : "/messages";

  return (
    <main id="main-content" className="mx-auto max-w-xl space-y-6 px-4 py-10">
      <div className="space-y-1">
        <Link to={`/bookings/${booking.id}`} className="type-label text-ink-secondary hover:text-ink">← Back to booking</Link>
        <h1 className="type-h1 text-ink-strong">Checkout</h1>
      </div>
      {!canPayOnline && (
        <NoticeBanner tone="warning" title="Checkout is switched off right now">
          Nothing can be charged yet. A booking shows as paid only after our payment provider confirms the money.
        </NoticeBanner>
      )}
      <section aria-labelledby="order-summary" className="space-y-3 rounded-xl border border-line bg-surface p-5">
        <h2 id="order-summary" className="type-h3 text-ink">Order summary</h2>
        <dl className="space-y-2 type-body-sm">
          <Row label="Artist">{booking.otherPartyName}</Row>
          <Row label="Service">{booking.title}</Row>
          <Row label="Event date">{formatDate(booking.eventDate)}</Row>
          <Row label="City">{booking.city}</Row>
          <div className="border-t border-line" />
          <Row label="Agreed amount">{formatPaise(agreedPaise)}</Row>
          <Row label="Cultgig service fee">{formatPaise(feePaise)}</Row>
          <Row label="Total" strong>{formatPaise(netPaise)}</Row>
          <div className="flex items-center justify-between pt-1">
            <dt className="text-ink-secondary">Payment status</dt>
            <dd><PaymentStatusBadge status={booking.paymentStatus} /></dd>
          </div>
        </dl>
        <p className="type-caption text-ink-secondary">
          {CANCELLATION_SUMMARY} <Link to="/refund-policy" className="underline underline-offset-2">Refund policy</Link>
        </p>
        {booking.status === "awaiting_payment" && booking.paymentDueAt && !windowClosed && (
          <p className="type-caption text-ink-secondary">Your 48-hour payment window: <ExpiryChip until={booking.paymentDueAt} kind="payment" /></p>
        )}

        {windowClosed && (
          <div className="space-y-3 rounded-lg bg-surface-low p-4">
            <h3 className="type-h4 text-ink">The payment window has closed</h3>
            <p className="type-body-sm text-ink-secondary">
              Offers are held for 48 hours. That time is up, so {booking.otherPartyName}'s date has been released and nothing was charged.
              Ask them for a fresh offer if you still want to book.
            </p>
            <Button asChild><Link to={askArtistTo}>Ask the artist for a fresh offer</Link></Button>
          </div>
        )}

        {alreadyPaid && (
          <p className="rounded-lg bg-surface-low p-3 type-body-sm text-ink">
            There's nothing to pay on this booking right now. <Link to={`/bookings/${booking.id}`} className="font-semibold text-brand">Open the booking</Link>
          </p>
        )}

        {payable && showGuide && <FirstBookingGuide onDismiss={dismissGuide} />}

        {payable && (
          <>
            <p className="type-caption text-ink-secondary">
              By paying you accept the <Link to="/terms" className="underline underline-offset-2">Terms</Link> and the{" "}
              <Link to="/refund-policy" className="underline underline-offset-2">cancellation policy</Link>.
            </p>
            <Button
              className="w-full"
              size="lg"
              disabled={!canPayOnline || !online || inProgress || showGuide}
              aria-busy={inProgress}
              onClick={() => void checkout.pay()}
            >
              <LockSimple aria-hidden />
              {phase === "starting" ? "Preparing secure checkout…" : phase === "confirming" ? "Confirming your payment…" : checkout.canRetry ? `Try again · ${formatPaise(netPaise)}` : `Pay ${formatPaise(netPaise)}`}
            </Button>
            {!online && <p role="status" className="type-body-sm text-ink-secondary">You're offline. Reconnect to pay. Nothing has been charged.</p>}
          </>
        )}

        {checkout.canRetry && booking.paymentDueAt && !windowClosed && (
          <p className="type-body-sm text-ink-secondary">
            Not now? <Link to={`/bookings/${booking.id}`} className="font-semibold text-brand">Pay later</Link> from the booking.
            {" "}Time left: <ExpiryChip until={booking.paymentDueAt} kind="payment" />
          </p>
        )}

        <div role="status" aria-live="polite">
          <p
            ref={result}
            tabIndex={-1}
            className={checkout.message ? "rounded-lg bg-surface-low p-3 type-body-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-brand" : "sr-only"}
          >
            {phase === "open" && !checkout.failure ? "The secure payment window is open. Do not close this window." : checkout.message}
          </p>
        </div>

        {phase === "confirmed" && (
          <Button asChild className="w-full"><Link to={`/bookings/${booking.id}`}>View your booking</Link></Button>
        )}
        {(phase === "unconfirmed" || phase === "refunding") && (
          <Button asChild variant="outline" className="w-full"><Link to="/client/bookings">Go to my bookings</Link></Button>
        )}
        <p className="type-caption text-ink-secondary">Your booking is confirmed only when our payment provider tells us the money has arrived. Read <Link to="/legal/payments-and-fees" className="underline underline-offset-2">Payments & Fees</Link>. Never pay an artist outside Cultgig: <Link to="/safety" className="underline underline-offset-2">how to stay safe</Link>.</p>
      </section>

      {(phase === "open") && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-ink-strong/60 p-6 sm:items-center" aria-hidden="true">
          <div className="max-w-sm rounded-xl bg-surface p-6 text-center shadow-lg">
            <p className="type-h3 text-ink-strong">Do not close this window</p>
            <p className="mt-2 type-body-sm text-ink-secondary">Finish paying in the secure window. We'll confirm it here.</p>
          </div>
        </div>
      )}
    </main>
  );
}

export function CheckoutPage({ bookingId }: { bookingId: string }) {
  usePageMeta("Checkout");
  const { backend, viewer, refresh } = useMarketplace();
  const [loaded, setLoaded] = useState<{ id: string; booking: BookingDetails | null } | null>(null);
  const [reloadId, setReloadId] = useState(0);

  useEffect(() => {
    if (!viewer) return;
    let active = true;
    backend.market.getBooking(bookingId)
      .then((booking) => { if (active) setLoaded({ id: bookingId, booking }); })
      .catch(() => { if (active) setLoaded({ id: bookingId, booking: null }); });
    return () => { active = false; };
  }, [backend, bookingId, viewer, reloadId]);

  if (loaded?.id !== bookingId) return <ListSkeleton />;
  if (loaded.booking?.viewerRole !== "client") {
    return <NotFoundState title="Checkout not available" description="This booking doesn't exist or isn't yours to pay for." backTo="/client/bookings" backLabel="Your bookings" />;
  }
  return (
    <Checkout
      booking={loaded.booking}
      onSettled={() => {
        setReloadId((value) => value + 1);
        void refresh();
      }}
    />
  );
}

const statusContent = {
  success: {
    icon: CheckCircle,
    tone: "text-status-success",
    title: "We're confirming your payment",
    body: "Returning from the payment page doesn't confirm a payment by itself. Your booking updates to Paid only after Cultgig receives a verified confirmation from the payment provider. This usually takes a minute.",
  },
  pending: { icon: Clock, tone: "text-status-warning", title: "Payment pending", body: "Your payment is being processed. We'll notify you when the provider confirms it. Don't pay again in the meantime." },
  failed: { icon: XCircle, tone: "text-status-error", title: "Payment didn't go through", body: "No money was taken, or any amount held will be released by your bank. You can try again from the booking." },
} as const;

export function PaymentStatusPage({ status }: { status: string }) {
  usePageMeta("Payment status");
  const content = statusContent[status as keyof typeof statusContent];
  if (!content) return <NotFoundState />;
  const IconCmp = content.icon ?? WarningCircle;
  return (
    <main id="main-content" className="mx-auto flex max-w-lg flex-col items-center gap-4 px-4 py-16 text-center">
      {/* A payment result is announced when it appears; a failure interrupts, the rest wait their turn. */}
      <div role={status === "failed" ? "alert" : "status"} className="flex flex-col items-center gap-4">
        <IconCmp size={48} weight="fill" className={content.tone} aria-hidden />
        <h1 className="type-h1 text-ink-strong">{content.title}</h1>
        <p className="type-body text-ink-secondary">{content.body}</p>
      </div>
      <Button asChild>
        <Link to="/client/bookings">Go to my bookings</Link>
      </Button>
    </main>
  );
}

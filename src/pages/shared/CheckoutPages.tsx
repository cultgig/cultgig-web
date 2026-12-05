import { useEffect, useState } from "react";
import { CheckCircle, Clock, LockSimple, WarningCircle, XCircle } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { ListSkeleton, NotFoundState } from "@/components/shared/states";
import { canPayOnline } from "@/config/env";
import { formatPaise } from "@/domain/money";
import { useRazorpayCheckout } from "@/features/payments/useRazorpayCheckout";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import type { BookingDetails } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate } from "@/utils/format";

function Checkout({ booking, onSettled }: { booking: BookingDetails; onSettled: () => void }) {
  const { backend, viewer } = useMarketplace();
  const checkout = useRazorpayCheckout({
    bookingId: booking.id,
    api: backend.market,
    prefill: { email: viewer?.email ?? "", name: viewer?.displayName },
    description: `Booking: ${booking.title}`,
    onSettled,
  });
  const { agreedPaise, feePaise, netPaise } = booking.money;
  const payable = booking.status === "awaiting_payment" && checkout.phase !== "unconfirmed";

  return (
    <main id="main-content" className="mx-auto max-w-xl space-y-6 px-4 py-10">
      <div className="space-y-1">
        <Link to={`/bookings/${booking.id}`} className="type-label text-ink-secondary hover:text-ink">← Back to booking</Link>
        <h1 className="type-h1 text-ink-strong">Checkout</h1>
      </div>
      {!canPayOnline && (
        <NoticeBanner tone="warning" title="Online payment isn't available yet">
          Checkout stays off until a payment provider approves the platform. A booking shows as paid only after the provider confirms it.
        </NoticeBanner>
      )}
      <section className="space-y-3 rounded-xl border border-line bg-surface p-5">
        <h2 className="type-h3 text-ink">{booking.title}</h2>
        <p className="type-body-sm text-ink-secondary">
          {booking.otherPartyName} · {formatDate(booking.eventDate)} · {booking.city}
        </p>
        <div className="space-y-2 border-t border-line pt-3 type-body-sm">
          <div className="flex justify-between"><span className="text-ink-secondary">Agreed amount</span><span className="tabular-nums">{formatPaise(agreedPaise)}</span></div>
          <div className="flex justify-between"><span className="text-ink-secondary">Platform fee</span><span className="tabular-nums">{formatPaise(feePaise)}</span></div>
          <div className="flex justify-between border-t border-line pt-2 type-h4"><span>Total</span><span className="tabular-nums">{formatPaise(netPaise)}</span></div>
          <div className="flex items-center justify-between pt-1"><span className="text-ink-secondary">Payment status</span><PaymentStatusBadge status={booking.paymentStatus} /></div>
        </div>
        {payable && (
          <Button className="w-full" size="lg" disabled={!canPayOnline || checkout.busy} onClick={() => void checkout.pay()}>
            <LockSimple aria-hidden />
            {checkout.phase === "starting" ? "Preparing secure checkout…" : checkout.canRetry ? "Try again" : `Pay ${formatPaise(netPaise)}`}
          </Button>
        )}
        <p role="status" className={checkout.message ? "rounded-lg bg-surface-low p-3 type-body-sm text-ink" : "sr-only"}>{checkout.message}</p>
        <p className="type-caption text-ink-secondary">The total comes from the accepted offer. Your booking is confirmed only when our payment provider tells us the money has arrived. Read <Link to="/legal/payments-and-fees" className="underline underline-offset-2">Payments & Fees</Link>.</p>
      </section>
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
      <IconCmp size={48} weight="fill" className={content.tone} aria-hidden />
      <h1 className="type-h1 text-ink-strong">{content.title}</h1>
      <p className="type-body text-ink-secondary">{content.body}</p>
      <Button asChild>
        <Link to="/client/bookings">Go to my bookings</Link>
      </Button>
    </main>
  );
}

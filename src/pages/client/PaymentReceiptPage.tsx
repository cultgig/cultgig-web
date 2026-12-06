import { useCallback, useEffect, useState } from "react";
import { Printer } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { ErrorState, ListSkeleton } from "@/components/shared/states";
import { toUserMessage } from "@/domain/errors";
import { formatPaise } from "@/domain/money";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import type { PaymentReceipt } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate } from "@/utils/format";

const REFUND_LABEL = { pending: "In progress", processed: "Refunded", failed: "Being retried" } as const;

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-6 border-b border-line py-2 ${strong ? "font-semibold text-ink-strong" : "text-ink"}`}>
      <dt>{label}</dt>
      <dd className="text-right tabular-nums">{value}</dd>
    </div>
  );
}

/** Printed with the browser's own dialog (the print: classes hide the chrome); no PDF library. */
export default function PaymentReceiptPage({ bookingId }: { bookingId: string }) {
  usePageMeta("Payment receipt");
  const { backend } = useMarketplace();
  const [receipt, setReceipt] = useState<PaymentReceipt | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    setReceipt(null);
    backend.market.getPaymentReceipt(bookingId).then(setReceipt, (failure) => setError(toUserMessage(failure)));
  }, [backend, bookingId]);
  useEffect(load, [load]);

  return (
    <main id="main" className="mx-auto max-w-2xl space-y-6 px-4 py-8 print:max-w-none print:py-0">
      <div className="flex flex-wrap justify-between gap-3 print:hidden">
        <Button asChild variant="ghost">
          <Link to="/client/payments">Back to payments</Link>
        </Button>
        {receipt && (
          <Button onClick={() => window.print()}>
            <Printer aria-hidden /> Print or save as PDF
          </Button>
        )}
      </div>
      {error && (
        <>
          <h1 className="type-h2 text-ink-strong">Payment receipt</h1>
          <ErrorState description={error} onRetry={load} />
        </>
      )}
      {!error && !receipt && <ListSkeleton count={3} />}
      {receipt && (
        <article className="space-y-6" aria-labelledby="receipt-title">
          <header>
            <p className="type-label text-ink-secondary">Cultgig</p>
            <h1 id="receipt-title" className="type-h2 text-ink-strong">Payment receipt</h1>
            <p className="type-body-sm text-ink-secondary">Receipt no. {receipt.receiptNumber}</p>
          </header>
          <dl className="type-body-sm">
            <Line label="Date paid" value={formatDate(receipt.paidAt)} />
            <Line label="Client" value={receipt.clientName} />
            <Line label="Artist" value={receipt.artistName} />
            <Line label="Event" value={receipt.eventTitle} />
            <Line label="Event date and city" value={`${formatDate(receipt.eventDate)} · ${receipt.city}`} />
            <Line label="Booking reference" value={receipt.bookingId} />
            <Line label="Razorpay payment ID" value={receipt.razorpayPaymentId || "Not available"} />
          </dl>
          <dl>
            <Line label="Agreed amount" value={formatPaise(receipt.agreedPaise)} />
            <Line label="Cultgig service fee" value={formatPaise(receipt.serviceFeePaise)} />
            <Line label="Total paid" value={formatPaise(receipt.totalPaise)} strong />
          </dl>
          <section aria-labelledby="refund-history" className="space-y-2">
            <h2 id="refund-history" className="type-h4 text-ink">Refunds</h2>
            {receipt.refunds.length ? (
              <ul className="type-body-sm">
                {receipt.refunds.map((refund) => (
                  <li key={`${refund.at}-${refund.amountPaise}`} className="flex justify-between gap-6 border-b border-line py-2">
                    <span>{formatDate(refund.at)} · {refund.reason} · {REFUND_LABEL[refund.status]}</span>
                    <span className="tabular-nums">{formatPaise(refund.amountPaise)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="type-body-sm text-ink-secondary">No refunds on this payment.</p>
            )}
          </section>
          <section aria-labelledby="tax-note" className="space-y-2 rounded-lg border border-line p-4 type-body-sm">
            <h2 id="tax-note" className="type-h4 text-ink">Tax information</h2>
            <p className="text-ink-secondary">
              How GST applies to the Cultgig service fee is still to be confirmed. This receipt records a payment. It is not a tax invoice.
            </p>
            <p>
              Cultgig GSTIN:{" "}
              <span data-placeholder="gstin" className="rounded bg-status-warning-soft px-1.5 py-0.5 font-semibold text-status-warning">
                [GSTIN to be added once our CA confirms it]
              </span>
            </p>
          </section>
        </article>
      )}
    </main>
  );
}

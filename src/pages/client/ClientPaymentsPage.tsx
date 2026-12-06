import { Receipt } from "@phosphor-icons/react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { BookingStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { PageHeader } from "@/components/shared/primitives";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/shared/states";
import { formatPaise } from "@/domain/money";
import { isDemoMode } from "@/config/env";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate } from "@/utils/format";

const RECEIPT_STATUSES = new Set(["paid", "refund_pending", "refunded"]);

export default function ClientPaymentsPage() {
  usePageMeta("Billing");
  const { bookings, viewer, loading, loadError, refresh } = useMarketplace();
  const mine = bookings.filter((b) => b.clientUserId === viewer?.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <div className="space-y-6">
      <PageHeader title="Billing & payments" description="What you agreed, what Cultgig charges, and what you've paid, for every booking." />
      {isDemoMode && (
        <NoticeBanner tone="warning" title="Demo mode: no real payments">
          Nothing on this page was charged. Amounts are the agreed prices in the demo data.
        </NoticeBanner>
      )}
      {loading && !mine.length ? (
        <ListSkeleton count={4} />
      ) : loadError && !mine.length ? (
        <ErrorState title="We couldn't load your payments" description={loadError} onRetry={() => void refresh()} />
      ) : mine.length ? (
        <>
        {/* On phones each booking is a card; the table is for wider screens. */}
        <ul className="space-y-3 md:hidden" aria-label="Your bookings with their amounts and payment status">
          {mine.map((b) => (
            <li key={b.id} className="space-y-3 rounded-xl border border-line bg-surface p-4">
              <div className="space-y-1">
                <Link to={`/bookings/${b.id}`} className="type-h4 text-brand underline underline-offset-4 touch:inline-flex touch:min-h-11 touch:items-center">{b.title}</Link>
                <p className="type-caption text-ink-secondary">{b.artistName} · {formatDate(b.eventDate)}</p>
                <div className="flex flex-wrap items-center gap-2"><BookingStatusBadge status={b.status} /><PaymentStatusBadge status={b.paymentStatus} /></div>
              </div>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 type-body-sm">
                <dt className="text-ink-secondary">Agreed</dt><dd className="text-right tabular-nums">{formatPaise(b.grossAmountPaise - b.platformFeePaise)}</dd>
                <dt className="text-ink-secondary">Service fee</dt><dd className="text-right tabular-nums">{formatPaise(b.platformFeePaise)}</dd>
                <dt className="font-semibold text-ink">Total</dt><dd className="text-right font-semibold tabular-nums text-ink">{formatPaise(b.grossAmountPaise)}</dd>
                <dt className="text-ink-secondary">Paid on</dt><dd className="text-right">{b.paidAt ? formatDate(b.paidAt) : "Not paid yet"}</dd>
              </dl>
              {RECEIPT_STATUSES.has(b.paymentStatus) ? (
                <Link to={`/client/payments/${b.id}/receipt`} className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-4">Download receipt<span className="sr-only"> for {b.title}</span></Link>
              ) : b.status === "awaiting_payment" ? (
                <Link to={`/checkout/${b.id}`} className="inline-flex min-h-11 items-center font-semibold text-brand underline underline-offset-4">Pay now<span className="sr-only"> for {b.title}</span></Link>
              ) : null}
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto rounded-xl border border-line bg-surface md:block">
          <Table>
            <caption className="sr-only">Your bookings with their amounts and payment status</caption>
            <TableHeader>
              <TableRow>
                <TableHead>Booking</TableHead>
                <TableHead>Event date</TableHead>
                <TableHead className="text-right">Agreed</TableHead>
                <TableHead className="text-right">Service fee</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Payment</TableHead>
                <TableHead>Paid on</TableHead>
                <TableHead><span className="sr-only">Receipt</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mine.map((b) => (
                <TableRow key={b.id}>
                  <TableCell>
                    <Link to={`/bookings/${b.id}`} className="text-brand hover:underline">{b.title}</Link>
                    <span className="block type-caption text-ink-secondary">{b.artistName} · <BookingStatusBadge status={b.status} /></span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{formatDate(b.eventDate)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatPaise(b.grossAmountPaise - b.platformFeePaise)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatPaise(b.platformFeePaise)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatPaise(b.grossAmountPaise)}</TableCell>
                  <TableCell><PaymentStatusBadge status={b.paymentStatus} /></TableCell>
                  <TableCell className="whitespace-nowrap">{b.paidAt ? formatDate(b.paidAt) : "—"}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {RECEIPT_STATUSES.has(b.paymentStatus) ? (
                      <Link to={`/client/payments/${b.id}/receipt`} className="font-semibold text-brand hover:underline">
                        Download receipt<span className="sr-only"> for {b.title}</span>
                      </Link>
                    ) : b.status === "awaiting_payment" ? (
                      <Link to={`/checkout/${b.id}`} className="font-semibold text-brand hover:underline">
                        Pay now<span className="sr-only"> for {b.title}</span>
                      </Link>
                    ) : (
                      <span className="text-ink-secondary">No receipt yet</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        </>
      ) : (
        <EmptyState icon={Receipt} title="No transactions yet" description="Bookings appear here once you accept an artist's offer." action={{ label: "Find artists", to: "/explore" }} />
      )}
      <p className="type-caption text-ink-secondary">
        Receipts open a printable page. <Link to="/legal/payments-and-fees" className="underline underline-offset-2">How payments and fees work</Link>
      </p>
    </div>
  );
}

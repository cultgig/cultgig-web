import { Receipt } from "@phosphor-icons/react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { BookingStatusBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { PageHeader } from "@/components/shared/primitives";
import { EmptyState } from "@/components/shared/states";
import { formatPaise } from "@/domain/money";
import { isDemoMode } from "@/config/env";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate } from "@/utils/format";

const RECEIPT_STATUSES = new Set(["paid", "refund_pending", "refunded"]);

export default function ClientPaymentsPage() {
  usePageMeta("Billing");
  const { bookings, viewer } = useMarketplace();
  const mine = bookings.filter((b) => b.clientUserId === viewer?.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <div className="space-y-6">
      <PageHeader title="Billing & payments" description="What you agreed, what Cultgig charges, and what you've paid, for every booking." />
      {isDemoMode && (
        <NoticeBanner tone="warning" title="Demo mode: no real payments">
          Nothing on this page was charged. Amounts are the agreed prices in the demo data.
        </NoticeBanner>
      )}
      {mine.length ? (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface">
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
      ) : (
        <EmptyState icon={Receipt} title="No transactions yet" description="Bookings appear here once you accept an artist's offer." action={{ label: "Find artists", to: "/explore" }} />
      )}
      <p className="type-caption text-ink-secondary">
        Receipts open a printable page. <Link to="/legal/payments-and-fees" className="underline underline-offset-2">How payments and fees work</Link>
      </p>
    </div>
  );
}

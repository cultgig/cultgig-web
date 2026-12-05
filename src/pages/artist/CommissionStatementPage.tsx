import { useCallback, useEffect, useState } from "react";
import { Printer } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { ErrorState, ListSkeleton } from "@/components/shared/states";
import { toUserMessage } from "@/domain/errors";
import { formatPaise } from "@/domain/money";
import { PAYOUT_STATUS_LABELS } from "@/domain/payouts";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import type { EarningsRow } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate } from "@/utils/format";

type Statement = EarningsRow & { artistName: string };

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-6 border-b border-line py-2 ${strong ? "font-semibold text-ink-strong" : "text-ink"}`}>
      <dt>{label}</dt>
      <dd className="text-right tabular-nums">{value}</dd>
    </div>
  );
}

/** Printed with the browser's own dialog, so it has no workspace chrome around it. */
export default function CommissionStatementPage({ bookingId }: { bookingId: string }) {
  usePageMeta("Commission statement");
  const { backend } = useMarketplace();
  const [statement, setStatement] = useState<Statement | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    backend.market.getCommissionStatement(bookingId).then(setStatement, (failure) => setError(toUserMessage(failure)));
  }, [backend, bookingId]);
  useEffect(load, [load]);

  return (
    <main id="main" className="mx-auto max-w-2xl space-y-6 px-4 py-8 print:max-w-none print:py-0">
      <div className="flex flex-wrap justify-between gap-3 print:hidden">
        <Button asChild variant="ghost">
          <Link to="/artist/earnings">Back to earnings</Link>
        </Button>
        {statement && (
          <Button onClick={() => window.print()}>
            <Printer aria-hidden /> Print or save as PDF
          </Button>
        )}
      </div>
      {error && <ErrorState description={error} onRetry={load} />}
      {!error && !statement && <ListSkeleton count={3} />}
      {statement && (
        <article className="space-y-6">
          <header>
            <p className="type-label text-ink-secondary">Cultgig</p>
            <h1 className="type-h2 text-ink-strong">Commission statement</h1>
          </header>
          <dl className="type-body-sm">
            <Line label="Artist" value={statement.artistName} />
            <Line label="Client" value={statement.clientName} />
            <Line label="Event" value={statement.eventTitle} />
            <Line label="Event date and city" value={`${formatDate(statement.eventDate)} · ${statement.city}`} />
            <Line label="Booking reference" value={statement.bookingId} />
            <Line label="Client paid on" value={formatDate(statement.bookedAt)} />
          </dl>
          <dl>
            <Line label="Agreed amount" value={formatPaise(statement.agreedPaise)} />
            <Line label="Less: Cultgig commission" value={`− ${formatPaise(statement.commissionPaise)}`} />
            {statement.status !== "reversed" && statement.receivePaise !== statement.agreedPaise - statement.commissionPaise && (
              <Line label="Less: dispute adjustment" value={`− ${formatPaise(statement.agreedPaise - statement.commissionPaise - statement.receivePaise)}`} />
            )}
            <Line label={statement.status === "reversed" ? "Payout (reversed, not payable)" : "You receive"} value={formatPaise(statement.receivePaise)} strong />
          </dl>
          <dl className="type-body-sm">
            <Line label="Payout status" value={PAYOUT_STATUS_LABELS[statement.status]} />
            {statement.paidAt && <Line label="Paid out on" value={formatDate(statement.paidAt)} />}
            {statement.utr && <Line label="UTR" value={statement.utr} />}
          </dl>
          <p className="type-caption text-ink-secondary">This statement shows how the booking amount was split. It is not a tax invoice.</p>
        </article>
      )}
    </main>
  );
}

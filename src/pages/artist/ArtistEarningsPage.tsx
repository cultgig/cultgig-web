import { useCallback, useEffect, useRef, useState } from "react";
import { CurrencyInr, DownloadSimple } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { DatePicker, Field, PageHeader, StatTile } from "@/components/shared/primitives";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/shared/states";
import { isDemoMode } from "@/config/env";
import { toUserMessage } from "@/domain/errors";
import { formatPaise } from "@/domain/money";
import { PAYOUT_STATUS_LABELS, type EarningsGroup } from "@/domain/payouts";
import { downloadCsv, ledgerCsv } from "@/features/payouts/ledgerCsv";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import type { EarningsFilters, EarningsRow, EarningsSummaryResult } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate, todayDateOnly } from "@/utils/format";

/** Radix Select has no empty value, so "All" needs a stand-in. */
const ALL = "all";

const GROUP_OPTIONS: { value: EarningsGroup | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "held", label: "Held until completion" },
  { value: "processing", label: "Releasable / processing" },
  { value: "paid", label: "Paid out" },
  { value: "reversed", label: "Reversed" },
];

function statusNote(row: EarningsRow): string {
  if (row.status === "paid" && row.paidAt) return `${formatDate(row.paidAt)}${row.utr ? `, UTR ${row.utr}` : ""}`;
  if (row.status === "held" && row.releaseAfter) return `Releases after ${formatDate(row.releaseAfter)}`;
  return "";
}

export default function ArtistEarningsPage() {
  usePageMeta("Earnings");
  const { backend } = useMarketplace();
  const [summary, setSummary] = useState<EarningsSummaryResult | null>(null);
  const [filters, setFilters] = useState<{ group: EarningsGroup | ""; from: string; to: string }>({ group: "", from: "", to: "" });
  const [ledger, setLedger] = useState<{ rows: EarningsRow[]; next: string | null } | null>(null);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  // Answers for filters that have since changed are thrown away.
  const request = useRef(0);

  const load = useCallback(async (cursor?: string) => {
    const mine = ++request.current;
    const query: EarningsFilters = {
      ...(filters.group ? { group: filters.group } : {}),
      ...(filters.from ? { from: filters.from } : {}),
      ...(filters.to ? { to: filters.to } : {}),
      ...(cursor ? { cursor } : {}),
    };
    setError("");
    if (!cursor) setLedger(null);
    setLoadingMore(Boolean(cursor));
    try {
      const [page, totals] = await Promise.all([
        backend.market.listEarnings(query),
        cursor ? null : backend.market.getEarningsSummary(),
      ]);
      if (mine !== request.current) return;
      if (totals) setSummary(totals);
      setLedger((current) => ({ rows: cursor ? [...(current?.rows ?? []), ...page.items] : page.items, next: page.nextCursor }));
    } catch (failure) {
      if (mine === request.current) setError(toUserMessage(failure));
    } finally {
      if (mine === request.current) setLoadingMore(false);
    }
  }, [backend, filters]);

  useEffect(() => { void load(); }, [load]);

  const filtered = Boolean(filters.group || filters.from || filters.to);

  return (
    <div className="space-y-6">
      <PageHeader title="Earnings" description="What you've earned through Cultgig and where each payout stands." />
      {isDemoMode && (
        <NoticeBanner title="The demo takes no money">Earnings stay at ₹0 here. They appear once a client pays for a booking.</NoticeBanner>
      )}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatTile label="This month" value={summary ? formatPaise(summary.thisMonthPaise) : "—"} hint="Bookings paid this month" />
        <StatTile label="Held until completion" value={summary ? formatPaise(summary.heldPaise) : "—"} />
        <StatTile label="Releasable / processing" value={summary ? formatPaise(summary.processingPaise) : "—"} />
        <StatTile label="Paid out" value={summary ? formatPaise(summary.paidPaise) : "—"} />
        <StatTile label="Lifetime" value={summary ? formatPaise(summary.lifetimePaise) : "—"} hint="Last 5 years, without reversals" />
      </div>
      <Button asChild variant="outline">
        <Link to="/artist/earnings/payouts">Payout set-up</Link>
      </Button>

      <div className="flex flex-wrap items-end gap-3">
        <Field id="earn-status" label="Status">
          <Select value={filters.group || ALL} onValueChange={(value) => setFilters({ ...filters, group: value === ALL ? "" : (value as EarningsGroup) })}>
            <SelectTrigger id="earn-status" className="w-60"><SelectValue /></SelectTrigger>
            <SelectContent>
              {GROUP_OPTIONS.map((option) => <SelectItem key={option.value || ALL} value={option.value || ALL}>{option.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </Field>
        <Field id="earn-from" label="Paid from">
          <DatePicker id="earn-from" value={filters.from} placeholder="Any date" onChange={(from) => setFilters({ ...filters, from, to: filters.to && filters.to < from ? "" : filters.to })} />
        </Field>
        <Field id="earn-to" label="Paid to">
          <DatePicker id="earn-to" value={filters.to} placeholder="Any date" minDate={filters.from || undefined} onChange={(to) => setFilters({ ...filters, to })} />
        </Field>
        {(filters.from || filters.to) && (
          <Button variant="ghost" onClick={() => setFilters({ ...filters, from: "", to: "" })}>Clear dates</Button>
        )}
        <Button
          variant="outline"
          disabled={!ledger?.rows.length}
          onClick={() => downloadCsv(`cultgig-earnings-${todayDateOnly()}.csv`, ledgerCsv(ledger!.rows))}
        >
          <DownloadSimple aria-hidden /> Export CSV
        </Button>
      </div>

      {error && <ErrorState description={error} onRetry={() => void load()} />}
      {!error && !ledger && <ListSkeleton count={3} />}
      {ledger && !ledger.rows.length && (
        <EmptyState
          icon={CurrencyInr}
          title={filtered ? "Nothing matches these filters" : "No earnings yet"}
          description={filtered ? "Try another status or date range." : "A booking appears here once the client pays."}
          action={filtered ? undefined : { label: "Discover gigs", to: "/artist/gigs" }}
        />
      )}
      {ledger && ledger.rows.length > 0 && (
        <>
          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
            <Table>
              <caption className="sr-only">Earnings by booking</caption>
              <TableHeader>
                <TableRow>
                  <TableHead>Event</TableHead>
                  <TableHead className="text-right">Agreed</TableHead>
                  <TableHead className="text-right">Cultgig commission</TableHead>
                  <TableHead className="text-right">You receive</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Statement</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ledger.rows.map((row) => (
                  <TableRow key={row.payoutId}>
                    <TableCell>
                      <Link to={`/bookings/${row.bookingId}`} className="text-brand hover:underline">{row.eventTitle}</Link>
                      <span className="block type-caption text-ink-secondary">{formatDate(row.eventDate)} · {row.clientName}</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{formatPaise(row.agreedPaise)}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatPaise(row.commissionPaise)}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{formatPaise(row.receivePaise)}</TableCell>
                    <TableCell>
                      {PAYOUT_STATUS_LABELS[row.status]}
                      <span className="block type-caption text-ink-secondary">{statusNote(row)}</span>
                    </TableCell>
                    <TableCell>
                      <Link to={`/artist/earnings/statement/${row.bookingId}`} className="text-brand hover:underline" aria-label={`Commission statement for ${row.eventTitle}`}>View</Link>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {ledger.next && (
            <div className="space-y-1">
              <Button variant="outline" disabled={loadingMore} onClick={() => void load(ledger.next!)}>
                {loadingMore ? "Loading…" : "Load more earnings"}
              </Button>
              <p className="type-caption text-ink-secondary">The CSV has the rows loaded so far.</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

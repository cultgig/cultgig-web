import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { SectionCard } from "@/components/shared/primitives";
import { toUserMessage } from "@/domain/errors";
import { formatPaise } from "@/domain/money";
import { normaliseUtr, type PayoutMethodInput } from "@/domain/payouts";
import type { Backend } from "@/services/backend";
import type { AdminPayout } from "@/services/backend/adminTypes";
import { useMarketplace } from "@/state/MarketplaceContext";
import { AdminData, AdminShell, TableCard, useAdminData, useAdminQueue } from "./shared";

const readPending = (backend: Backend, after?: string) => backend.admin.listPayoutQueue("pending_manual", after);
const readFailed = (backend: Backend, after?: string) => backend.admin.listPayoutQueue("failed", after);
const readRequests = (backend: Backend) => backend.admin.listPayoutSetupRequests();

function PayoutRow({ payout, onPaid }: { payout: AdminPayout; onPaid: () => void }) {
  const { run } = useMarketplace();
  const [method, setMethod] = useState<PayoutMethodInput | null>(null);
  const [utr, setUtr] = useState("");
  const [problem, setProblem] = useState("");

  const reveal = async () => {
    const result = await run((b) => b.admin.revealPayoutMethod(payout.payoutId));
    if (result) setMethod(result.method);
  };
  const markPaid = async (event: FormEvent) => {
    event.preventDefault();
    try {
      normaliseUtr(utr);
    } catch (failure) {
      return setProblem(toUserMessage(failure));
    }
    setProblem("");
    if (await run((b) => b.admin.markPayoutPaid(payout.payoutId, utr), { success: "Marked paid" })) onPaid();
  };

  return (
    <TableRow>
      <TableCell>{payout.artistName}<span className="block type-caption text-ink-secondary">{payout.bookingId}</span></TableCell>
      <TableCell className="tabular-nums">{formatPaise(payout.amountPaise)}</TableCell>
      <TableCell>
        {method ? (
          <span className="block break-all">
            {method.kind === "upi" ? method.upiId : <>{method.accountHolder}<br />{method.accountNumber}<br />{method.ifsc}</>}
          </span>
        ) : (
          <>
            <span className="block">{payout.masked || "No method"}</span>
            <Button size="sm" variant="outline" onClick={() => void reveal()}>Reveal (recorded)</Button>
          </>
        )}
      </TableCell>
      <TableCell>
        <form onSubmit={(event) => void markPaid(event)} className="flex gap-2">
          <Input aria-label={`UTR for ${payout.artistName}`} value={utr} onChange={(event) => setUtr(event.target.value)} placeholder="UTR" />
          <Button size="sm" type="submit">Mark paid</Button>
        </form>
        {problem && <p role="alert" className="type-caption text-status-error">{problem}</p>}
      </TableCell>
    </TableRow>
  );
}

export default function AdminPayoutsPage() {
  const { run } = useMarketplace();
  const pending = useAdminQueue(readPending);
  const failed = useAdminQueue(readFailed);
  const requests = useAdminData(readRequests);
  const [accountIds, setAccountIds] = useState<Record<string, string>>({});

  return (
    <AdminShell title="Payouts">
      <h2 className="type-h3 text-ink-strong">To pay by hand</h2>
      <AdminData {...pending}>
        {(page) => (
          <TableCard label="Payout queue" empty={!page.items.length}>
            <Table>
              <TableHeader><TableRow><TableHead>Artist</TableHead><TableHead>Amount</TableHead><TableHead>Pay to</TableHead><TableHead>After paying</TableHead></TableRow></TableHeader>
              <TableBody>{page.items.map((payout) => <PayoutRow key={payout.payoutId} payout={payout} onPaid={pending.load} />)}</TableBody>
            </Table>
          </TableCard>
        )}
      </AdminData>
      {pending.pager}

      <h2 className="type-h3 text-ink-strong">Failed transfers</h2>
      <AdminData {...failed}>
        {(page) => (
          <TableCard label="Failed transfers" empty={!page.items.length}>
            <Table>
              <TableBody>
                {page.items.map((payout) => (
                  <TableRow key={payout.payoutId}>
                    <TableCell>{payout.artistName}</TableCell>
                    <TableCell className="tabular-nums">{formatPaise(payout.amountPaise)}</TableCell>
                    <TableCell>
                      <Button size="sm" variant="outline" onClick={() => void run((b) => b.admin.retryPayout(payout.payoutId), { success: "Will be tried again" }).then(failed.load)}>Retry</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        )}
      </AdminData>
      {failed.pager}

      <SectionCard title="Route set-up requests" description="Add the artist in the Razorpay Dashboard (Route, Accounts), then record the account id.">
        <AdminData {...requests}>
          {(items) => items.length === 0 ? <p className="type-body-sm text-ink-secondary">No requests.</p> : (
            <ul className="space-y-3">
              {items.map((item) => (
                <li key={item.artistUserId} className="flex flex-wrap items-center gap-2 type-body-sm">
                  <span className="min-w-48">{item.name}, {item.email} ({item.status})</span>
                  <Input className="w-56" aria-label={`Account id for ${item.name}`} placeholder="acc_…" value={accountIds[item.artistUserId] ?? ""} onChange={(event) => setAccountIds({ ...accountIds, [item.artistUserId]: event.target.value })} />
                  {(["activated", "needs_clarification", "rejected"] as const).map((status) => (
                    <ConfirmDialog
                      key={status}
                      trigger={<Button size="sm" variant="outline">{status.replace("_", " ")}</Button>}
                      title={`Record ${item.name} as ${status.replace("_", " ")}?`}
                      description={<p>The artist is told.</p>}
                      confirmLabel="Record"
                      onConfirm={() => run((b) => b.admin.setLinkedAccount({ artistUserId: item.artistUserId, status, accountId: accountIds[item.artistUserId]?.trim() || undefined }), { success: "Recorded" }).then(requests.load)}
                    />
                  ))}
                </li>
              ))}
            </ul>
          )}
        </AdminData>
      </SectionCard>
    </AdminShell>
  );
}

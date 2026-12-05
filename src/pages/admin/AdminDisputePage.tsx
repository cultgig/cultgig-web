import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { DefinitionList, Field, SectionCard } from "@/components/shared/primitives";
import { toUserMessage } from "@/domain/errors";
import { assertDisputeSplit, type DisputeDecision } from "@/domain/disputes";
import { formatPaise } from "@/domain/money";
import { useRouter } from "@/lib/router";
import type { Backend } from "@/services/backend";
import type { AdminDispute } from "@/services/backend/adminTypes";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate, formatRelative } from "@/utils/format";
import { ChatLines } from "./ChatLines";
import { AdminData, AdminShell, useAdminData } from "./shared";

const toPaise = (rupees: string) => Math.round(Number(rupees) * 100);

function Decide({ dispute }: { dispute: AdminDispute }) {
  const { run } = useMarketplace();
  const { navigate } = useRouter();
  const [note, setNote] = useState("");
  const [refund, setRefund] = useState("");
  const [artist, setArtist] = useState("");
  const [problem, setProblem] = useState("");
  const { money } = dispute;
  const alreadyPaid = money.payoutStatus === "paid" || money.payoutStatus === "released";

  const send = async (decision: DisputeDecision) => {
    try {
      if (decision.outcome === "split") assertDisputeSplit(decision, money);
    } catch (failure) {
      return setProblem(toUserMessage(failure));
    }
    setProblem("");
    const done = await run(
      (b) => b.admin.decideDispute({ ...decision, bookingId: dispute.bookingId, note, acceptLoss: decision.outcome === "refund" && alreadyPaid }),
      { success: "Decision carried out" },
    );
    if (done) navigate("/admin/disputes");
  };
  const confirm = (label: string, warning: string, decision: DisputeDecision) => (
    <ConfirmDialog
      trigger={<Button variant="outline">{label}</Button>}
      title={`${label}?`}
      description={<p>{warning} This can't be undone.</p>}
      confirmLabel={label}
      onConfirm={() => send(decision)}
    />
  );

  return (
    <SectionCard title="Decide">
      <div className="space-y-3">
        {alreadyPaid && <p role="status" className="type-body-sm text-status-error">The artist's money has already been sent. A refund now comes out of Cultgig's money.</p>}
        <Field id="decision-note" label="Staff note" hint="Kept on the record. Not shown to either side.">
          <Textarea id="decision-note" maxLength={600} value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          {confirm("Release to artist", "The booking completes and the artist is paid as usual.", { outcome: "release" })}
          {money.refundablePaise > 0 && confirm("Refund client", `${formatPaise(money.refundablePaise)} goes back to the client, including the platform fee.`, { outcome: "refund" })}
        </div>
        {money.refundablePaise > 0 && !alreadyPaid && (
          <div className="flex flex-wrap items-end gap-2">
            <Field id="split-refund" label="Refund to client (₹)">
              <Input id="split-refund" inputMode="decimal" value={refund} onChange={(event) => setRefund(event.target.value)} />
            </Field>
            <Field id="split-artist" label="To artist (₹)">
              <Input id="split-artist" inputMode="decimal" value={artist} onChange={(event) => setArtist(event.target.value)} />
            </Field>
            {confirm("Split", `Client ${formatPaise(toPaise(refund) || 0)}, artist ${formatPaise(toPaise(artist) || 0)}. Cultgig keeps the rest.`, { outcome: "split", refundPaise: toPaise(refund) || 0, artistPaise: toPaise(artist) || 0 })}
          </div>
        )}
        {problem && <p role="alert" className="type-body-sm text-status-error">{problem}</p>}
      </div>
    </SectionCard>
  );
}

export default function AdminDisputePage({ bookingId }: { bookingId: string }) {
  const state = useAdminData(useCallback((backend: Backend) => backend.admin.getDispute(bookingId), [bookingId]));
  return (
    <AdminShell title="Dispute">
      <AdminData {...state}>
        {(dispute) => (
          <div className="space-y-4">
            <SectionCard title={dispute.reason}>
              <DefinitionList items={[
                { label: "Booking", value: `${dispute.bookingId} (${dispute.status})` },
                { label: "Event", value: `${formatDate(dispute.eventDate)}, ${dispute.city}` },
                { label: "Artist", value: dispute.artistName },
                { label: "Client", value: dispute.clientName },
                { label: "Agreed", value: formatPaise(dispute.agreedPaise) },
                { label: "Client paid", value: formatPaise(dispute.money.paidPaise) },
                { label: "Artist payout", value: `${formatPaise(dispute.money.artistPayoutPaise)} (${dispute.money.payoutStatus})` },
              ]} />
            </SectionCard>
            <SectionCard title="Both sides">
              <ul className="space-y-4 type-body-sm">
                {dispute.statements.map((statement, index) => (
                  <li key={`${statement.at}-${index}`}>
                    <p className="font-semibold text-ink">{statement.name} ({statement.role}), {formatRelative(statement.at)}</p>
                    <p className="whitespace-pre-wrap text-ink">{statement.details}</p>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {statement.evidence.map((url, image) => (
                        <a key={url} href={url} target="_blank" rel="noreferrer">
                          <img src={url} alt={`Evidence ${image + 1} from ${statement.name}`} className="h-24 w-24 rounded-lg border border-line object-cover" />
                        </a>
                      ))}
                    </div>
                  </li>
                ))}
                {dispute.reports.map((report, index) => (
                  <li key={`report-${index}`}>
                    <p className="font-semibold text-ink">{report.name}, reported {formatRelative(report.at)}</p>
                    <p className="whitespace-pre-wrap text-ink">{report.details}</p>
                  </li>
                ))}
              </ul>
            </SectionCard>
            <SectionCard title="Conversation" description="Private messages. This view is recorded.">
              <ChatLines lines={dispute.chat} />
            </SectionCard>
            {dispute.status === "disputed" && <Decide dispute={dispute} />}
          </div>
        )}
      </AdminData>
    </AdminShell>
  );
}

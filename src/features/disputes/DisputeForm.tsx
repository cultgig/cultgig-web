import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MediaUploader } from "@/components/shared/MediaUploader";
import { Field } from "@/components/shared/primitives";
import { MAX_DISPUTE_EVIDENCE } from "@/domain/disputes";
import type { Backend } from "@/services/backend";

/** Raise a dispute, or add your side to one that's open. */
export function DisputeForm({
  bookingId,
  mode,
  onDone,
  onClose,
}: {
  bookingId: string;
  mode: "open" | "respond";
  onDone: (send: (backend: Backend) => Promise<unknown>) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [evidenceIds, setEvidenceIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (mode === "open" && reason.trim().length < 3) return setProblem("Say briefly what the problem is.");
    if (details.trim().length < 5) return setProblem("Describe what happened.");
    setProblem("");
    setBusy(true);
    const input = { bookingId, details: details.trim(), evidenceIds };
    await onDone((b) => mode === "open" ? b.market.openDispute({ ...input, reason: reason.trim() }) : b.market.respondToDispute(input));
    setBusy(false);
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-3 rounded-lg border border-line p-3">
      <p className="type-body-sm text-ink-secondary">
        {mode === "open"
          ? "The artist's payout is frozen while Cultgig staff review the dispute. The other side is told a dispute was raised."
          : "Only Cultgig staff read this."}
      </p>
      {mode === "open" && (
        <Field id="dispute-reason" label="Problem" hint="Shared with the other side.">
          <Input id="dispute-reason" maxLength={160} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      )}
      <Field id="dispute-details" label="What happened?" hint="Read by Cultgig staff only.">
        <Textarea id="dispute-details" rows={4} maxLength={2_000} value={details} onChange={(event) => setDetails(event.target.value)} />
      </Field>
      <div className="space-y-1">
        <p className="type-label text-ink">Evidence images (up to {MAX_DISPUTE_EVIDENCE}, optional)</p>
        <MediaUploader
          purpose="disputeEvidence"
          contextId={bookingId}
          multiple
          currentCount={evidenceIds.length}
          onBusyChange={setUploading}
          onUploaded={(media) => setEvidenceIds((current) => [...current, media.publicId])}
        />
        {evidenceIds.length > 0 && <p role="status" className="type-caption text-ink-secondary">{evidenceIds.length} attached</p>}
      </div>
      {problem && <p role="alert" className="type-body-sm text-status-error">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || uploading}>
          {busy ? "Sending…" : mode === "open" ? "Raise dispute" : "Send"}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>Not now</Button>
      </div>
    </form>
  );
}

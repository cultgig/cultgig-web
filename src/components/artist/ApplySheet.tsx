import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/shared/primitives";
import { COVER_NOTE_MAX, COVER_NOTE_MIN, coverNoteProblem, quoteProblem } from "@/domain/applications";
import { toUserMessage } from "@/domain/errors";
import { computeBookingFees, FEES } from "@/domain/fees";
import { formatPaise, rupeesToPaise } from "@/domain/money";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { ServicePackage } from "@/types/marketplace";

const NO_SERVICE = "none";
const TIPS = [
  "Mention a similar event you did.",
  "Say what you'll bring and how long you'll play or work.",
  "Keep phone numbers, emails and links out. They unlock after the booking is confirmed.",
];

/** Digits with at most two decimals, so the value always converts to whole paise. */
function cleanRupees(value: string): string {
  const [whole = "", ...rest] = value.replace(/[^\d.]/g, "").split(".");
  return rest.length ? `${whole}.${rest.join("").slice(0, 2)}` : whole;
}

export function ApplySheet({
  gig,
  services,
  open,
  onOpenChange,
  onApplied,
}: {
  gig: { id: string; title: string };
  services: readonly ServicePackage[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApplied: () => void;
}) {
  const { run, pendingWrites } = useMarketplace();
  const [note, setNote] = useState("");
  const [quote, setQuote] = useState("");
  const [editingQuote, setEditingQuote] = useState(false);
  const [serviceId, setServiceId] = useState(NO_SERVICE);
  const [errors, setErrors] = useState<{ note?: string | null; quote?: string | null; form?: string }>({});

  const quotePaise = quote && Number.isFinite(Number(quote)) ? rupeesToPaise(Number(quote)) : 0;
  const payout = quoteProblem(quotePaise) ? null : computeBookingFees(quotePaise).artistPayoutPaise;
  const commissionPercent = Math.round(FEES.artistCommissionRate * 100);

  const chooseService = (value: string) => {
    setServiceId(value);
    const price = services.find((service) => service.id === value)?.priceInr;
    if (price != null) setQuote(String(price));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const next = { note: coverNoteProblem(note), quote: quoteProblem(quotePaise) };
    setErrors(next);
    if (next.note || next.quote) return;
    const sent = await run(
      (backend) => backend.market
        .applyToGig({ gigId: gig.id, coverNote: note.trim(), quotePaise, ...(serviceId === NO_SERVICE ? {} : { serviceId }) })
        .catch((error: unknown) => {
          setErrors({ form: toUserMessage(error) });
          throw error;
        }),
      { silent: true },
    );
    if (sent) {
      onOpenChange(false);
      onApplied();
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>Apply: {gig.title}</SheetTitle>
          <SheetDescription>Your quote is sent as your first offer. The client has three days to respond to it.</SheetDescription>
        </SheetHeader>
        <form noValidate onSubmit={(event) => void submit(event)} className="mt-5 space-y-5">
          <Field id="apply-note" label="Cover note" required error={errors.note}>
            <Textarea
              id="apply-note"
              rows={6}
              maxLength={COVER_NOTE_MAX}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              aria-describedby="apply-note-count apply-note-tips"
              aria-invalid={errors.note ? true : undefined}
            />
            <p id="apply-note-count" className="type-caption tabular-nums text-ink-secondary">
              {note.length}/{COVER_NOTE_MAX} characters, at least {COVER_NOTE_MIN}
            </p>
            <ul id="apply-note-tips" className="list-disc space-y-0.5 pl-4 type-caption text-ink-secondary">
              {TIPS.map((tip) => <li key={tip}>{tip}</li>)}
            </ul>
          </Field>

          {services.length > 0 && (
            <Field id="apply-service" label="Service (optional)" hint="Picking one fills in its price. You can still change your quote.">
              <Select value={serviceId} onValueChange={chooseService}>
                <SelectTrigger id="apply-service"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_SERVICE}>No specific service</SelectItem>
                  {services.map((service) => (
                    <SelectItem key={service.id} value={service.id}>
                      {service.title}{service.priceInr != null ? ` (${formatPaise(rupeesToPaise(service.priceInr))})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}

          <Field id="apply-quote" label="Your quote" required error={errors.quote}>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 type-body text-ink-secondary" aria-hidden>₹</span>
              <Input
                id="apply-quote"
                inputMode="decimal"
                autoComplete="off"
                className="pl-7 tabular-nums"
                // Grouped the Indian way while resting, plain while typing so the cursor stays put.
                value={editingQuote || !quote ? quote : Number(quote).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                onFocus={() => setEditingQuote(true)}
                onBlur={() => setEditingQuote(false)}
                onChange={(event) => setQuote(cleanRupees(event.target.value))}
                aria-invalid={errors.quote ? true : undefined}
              />
            </div>
          </Field>

          <div role="status" className="rounded-lg border border-line bg-surface-low p-3 type-body-sm text-ink">
            {payout === null
              ? `Enter a quote to see what you receive after Cultgig's ${commissionPercent}% commission.`
              : <>You receive <strong className="tabular-nums">{formatPaise(payout)}</strong> after Cultgig's {commissionPercent}% commission</>}
          </div>

          {errors.form && <p role="alert" className="type-body-sm text-status-error">{errors.form}</p>}

          <SheetFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={pendingWrites > 0}>{pendingWrites > 0 ? "Sending…" : "Send application"}</Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

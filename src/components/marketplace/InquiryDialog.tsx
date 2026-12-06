import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { CheckCircle } from "@phosphor-icons/react";
import { maskPreBookingMessage } from "@/domain/masking";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { DatePicker, Field } from "@/components/shared/primitives";
import { eventTypes } from "@/data/categories";
import { Link, useRouter } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { ArtistProfile, InquiryDetails } from "@/types/marketplace";
import { todayDateOnly } from "@/utils/format";

type Errors = Partial<Record<keyof InquiryDetails | "message", string>>;

/** What the dialog needs to know about the artist; a full profile or a public card both fit. */
export type InquiryTarget = Pick<ArtistProfile, "id" | "displayName" | "city"> & {
  /** With it, the date is checked against the artist's public availability as it is picked. */
  slug?: string;
  unavailableDates?: string[];
  viewerIsOwner?: boolean;
  ownerUserId?: string;
};

interface InquiryDialogProps {
  artist: InquiryTarget;
  /** Omit when the dialog is opened from elsewhere through `open`. */
  trigger?: ReactNode;
  mode?: "contact" | "quote";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Called after the inquiry is sent. Without it the client goes to the new conversation. */
  onSent?: (conversationId: string) => void;
  /** Called when sending failed (the reason is already shown as a message). */
  onFailed?: () => void;
}

/**
 * Direct hiring: a client contacts an artist without posting a gig.
 * Opens a conversation with structured event details; the artist replies with an offer.
 */
export function InquiryDialog({ artist, trigger, mode = "contact", open: controlledOpen, onOpenChange, onSent, onFailed }: InquiryDialogProps) {
  const { viewer, run, backend } = useMarketplace();
  const { navigate, pathname } = useRouter();
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = (next: boolean) => {
    setOwnOpen(next);
    onOpenChange?.(next);
  };
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [form, setForm] = useState<InquiryDetails & { message: string }>({
    eventTitle: "",
    eventType: "",
    eventDate: "",
    eventTime: "",
    city: artist.city,
    venue: "",
    duration: "",
    requirements: "",
    estimatedBudgetInr: null,
    budgetMinInr: null,
    message: "",
  });
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [dateCheck, setDateCheck] = useState<{ date: string; available: boolean } | null>(null);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const isOwn = artist.viewerIsOwner ?? (Boolean(viewer?.id && artist.ownerUserId && viewer.id === artist.ownerUserId));

  // The date is checked as soon as it is picked, so nobody writes a message for a day that's taken.
  useEffect(() => {
    if (!open || !artist.slug || !form.eventDate) return;
    let active = true;
    backend.market.getPublicAvailability(artist.slug, form.eventDate, form.eventDate)
      .then((result) => { if (active) setDateCheck({ date: form.eventDate, available: result.dates[0]?.available ?? false }); })
      .catch(() => { if (active) setDateCheck(null); });
    return () => { active = false; };
  }, [backend, artist.slug, form.eventDate, open]);
  const dateTaken = Boolean(form.eventDate) && (
    dateCheck?.date === form.eventDate ? !dateCheck.available : Boolean(artist.unavailableDates?.includes(form.eventDate))
  );
  const maskPreview = form.message.trim() ? maskPreBookingMessage(form.message) : null;

  const validate = (): Errors => {
    const e: Errors = {};
    if (!form.eventTitle.trim()) e.eventTitle = "Give your event a short title.";
    if (!form.eventType) e.eventType = "Choose the event type.";
    if (!form.eventDate) e.eventDate = "Choose the event date.";
    else if (dateTaken) e.eventDate = "The artist isn't available on this date. Choose another.";
    if (!form.city.trim()) e.city = "Add the city.";
    if (form.message.trim().length < 10) e.message = "Write a short message (at least 10 characters).";
    if (form.estimatedBudgetInr !== null && form.estimatedBudgetInr < 0) e.estimatedBudgetInr = "Budget can't be negative.";
    else if (form.budgetMinInr != null && form.estimatedBudgetInr !== null && form.budgetMinInr > form.estimatedBudgetInr) e.estimatedBudgetInr = "The highest budget can't be below the lowest.";
    return e;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length) return;
    setSubmitting(true);
    const { message, ...inquiry } = form;
    const conversationId = await run((b) => b.market.createInquiry({ artistProfileId: artist.id, inquiry, message }), { success: `Inquiry sent to ${artist.displayName}` });
    setSubmitting(false);
    if (!conversationId) onFailed?.();
    if (conversationId) {
      if (onSent) {
        setOpen(false);
        onSent(conversationId);
      } else {
        setSentTo(conversationId);
      }
    }
  };

  const handleOpen = (next: boolean) => {
    if (next && !viewer) {
      navigate(`/sign-in?redirect=${encodeURIComponent(pathname)}`);
      return;
    }
    if (!next) setSentTo(null);
    setOpen(next);
  };

  return (
    <Sheet open={open} onOpenChange={handleOpen}>
      {trigger && <SheetTrigger asChild>{trigger}</SheetTrigger>}
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>{mode === "quote" ? `Request a quote from ${artist.displayName}` : `Contact ${artist.displayName}`}</SheetTitle>
          <SheetDescription>
            Share your event details. {artist.displayName} will reply in Messages and can send you a formal offer. Nothing is booked until you accept an offer.
          </SheetDescription>
        </SheetHeader>
        {sentTo ? (
          <div role="status" className="space-y-4 py-6 text-center">
            <CheckCircle size={40} weight="fill" className="mx-auto text-status-success" aria-hidden />
            <p className="type-h3 text-ink">Request sent</p>
            <p className="type-body text-ink-secondary">Request sent — most artists reply within a day.</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button asChild><Link to={`/messages/${sentTo}`}>Open the conversation</Link></Button>
              <Button variant="outline" onClick={() => handleOpen(false)}>Done</Button>
            </div>
          </div>
        ) : isOwn ? (
          <p className="rounded-lg bg-surface-low p-4 type-body-sm text-ink-secondary">This is your own profile. Share its link with clients so they can contact you.</p>
        ) : (
          <form id="inquiry-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
            <Field id="inq-title" label="Event title" required error={errors.eventTitle} className="sm:col-span-2">
              <Input id="inq-title" value={form.eventTitle} onChange={(e) => set("eventTitle", e.target.value)} placeholder="e.g. Sunset dinner set for 60 guests" aria-invalid={Boolean(errors.eventTitle)} />
            </Field>
            <Field id="inq-type" label="Event type" required error={errors.eventType}>
              <Select value={form.eventType} onValueChange={(v) => set("eventType", v)}>
                <SelectTrigger id="inq-type" aria-invalid={Boolean(errors.eventType)}>
                  <SelectValue placeholder="Choose type" />
                </SelectTrigger>
                <SelectContent>
                  {eventTypes.map((t) => (
                    <SelectItem key={t} value={t}>
                      {t}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="inq-date" label="Date" required error={errors.eventDate} hint={dateTaken ? "The artist isn't available on this date. Choose another." : undefined}>
              <DatePicker id="inq-date" value={form.eventDate} onChange={(v) => set("eventDate", v)} minDate={todayDateOnly()} invalid={Boolean(errors.eventDate)} />
            </Field>
            <Field id="inq-time" label="Start time">
              <Input id="inq-time" type="time" value={form.eventTime} onChange={(e) => set("eventTime", e.target.value)} />
            </Field>
            <Field id="inq-duration" label="Duration">
              <Input id="inq-duration" value={form.duration} onChange={(e) => set("duration", e.target.value)} placeholder="e.g. 2 hours" />
            </Field>
            <Field id="inq-city" label="City" required error={errors.city}>
              <Input id="inq-city" value={form.city} onChange={(e) => set("city", e.target.value)} aria-invalid={Boolean(errors.city)} />
            </Field>
            <Field id="inq-venue" label="Venue or area">
              <Input id="inq-venue" value={form.venue} onChange={(e) => set("venue", e.target.value)} placeholder="Exact address can come later" />
            </Field>
            <Field id="inq-budget-min" label="Budget from (₹)" hint="Optional. A range helps the artist quote">
              <Input
                id="inq-budget-min"
                type="number"
                inputMode="numeric"
                min={0}
                value={form.budgetMinInr ?? ""}
                onChange={(e) => set("budgetMinInr", e.target.value === "" ? null : Number(e.target.value))}
                placeholder="e.g. 15000"
              />
            </Field>
            <Field id="inq-budget" label="Budget up to (₹)" error={errors.estimatedBudgetInr}>
              <Input
                id="inq-budget"
                type="number"
                inputMode="numeric"
                min={0}
                value={form.estimatedBudgetInr ?? ""}
                onChange={(e) => set("estimatedBudgetInr", e.target.value === "" ? null : Number(e.target.value))}
                placeholder="e.g. 25000"
                aria-invalid={Boolean(errors.estimatedBudgetInr)}
              />
            </Field>
            <Field id="inq-req" label="Requirements" className="sm:col-span-2">
              <Textarea id="inq-req" rows={3} value={form.requirements} onChange={(e) => set("requirements", e.target.value)} placeholder="Guest count, style, languages, equipment available at the venue…" />
            </Field>
            <Field id="inq-msg" label="Message" required error={errors.message ?? (maskPreview?.masked ? "Phone numbers, emails and links are hidden until your booking is confirmed. Say it in your own words and we'll keep the rest." : undefined)} className="sm:col-span-2">
              <Textarea id="inq-msg" rows={3} value={form.message} onChange={(e) => set("message", e.target.value)} placeholder={`Hi ${artist.displayName.split(" ")[0]}, …`} aria-invalid={Boolean(errors.message)} />
            </Field>
          </form>
        )}
        <SheetFooter className="gap-2">
          <p className="mr-auto self-center type-caption text-ink-secondary">
            Keep contact details in Cultgig until you've agreed terms. <Link to="/safety" className="underline underline-offset-2">Why?</Link>
          </p>
          {!isOwn && !sentTo && (
            <Button type="submit" form="inquiry-form" disabled={submitting || dateTaken}>
              {submitting ? "Sending…" : mode === "quote" ? "Request quote" : "Send inquiry"}
            </Button>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

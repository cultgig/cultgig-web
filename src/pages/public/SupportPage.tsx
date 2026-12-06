import { useState, type FormEvent } from "react";
import { CheckCircle, Envelope, Lifebuoy, Scales, ShieldWarning } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { Field, PageHeader, SectionCard } from "@/components/shared/primitives";
import { isDemoMode } from "@/config/env";
import { siteConfig } from "@/config/site";
import { useOnline } from "@/hooks/useOnline";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link, useRouter } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import { SUPPORT_CATEGORIES, type SupportCategory, type SupportTicket } from "@/types/marketplace";

const categoryLabels: Record<SupportCategory, string> = {
  payment: "Payment or refund",
  booking: "A booking",
  artist_issue: "An artist or client",
  account: "My account",
  bug: "Something is broken",
  other: "Something else",
};

const SUBJECT_MIN = 5;
const MESSAGE_MIN = 20;
const MESSAGE_MAX = 2000;

export function SupportPage() {
  usePageMeta("Contact & support");
  const { viewer, run, supportTickets } = useMarketplace();
  const { query } = useRouter();
  const bookingFromLink = query.get("booking") ?? "";
  const [form, setForm] = useState({
    subject: "",
    category: (bookingFromLink ? "booking" : "account") as SupportCategory,
    message: "",
    bookingId: bookingFromLink,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [created, setCreated] = useState<SupportTicket | null>(null);
  const [busy, setBusy] = useState(false);
  const online = useOnline();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (form.subject.trim().length < SUBJECT_MIN) next.subject = `Add a subject of at least ${SUBJECT_MIN} characters.`;
    if (form.message.trim().length < MESSAGE_MIN) next.message = `Describe the problem in at least ${MESSAGE_MIN} characters.`;
    if (form.bookingId.trim() && !/^[a-f\d]{24}$/i.test(form.bookingId.trim()) && !isDemoMode) next.bookingId = "That booking reference doesn't look right. Copy it from the booking page.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    const ticket = await run((b) => b.market.createSupportTicket({
      subject: form.subject.trim(),
      category: form.category,
      message: form.message.trim(),
      ...(form.bookingId.trim() ? { bookingId: form.bookingId.trim() } : {}),
    }));
    setBusy(false);
    if (ticket) setCreated(ticket);
  };

  return (
    <main id="main-content" className="page-container max-w-5xl space-y-8 py-10">
      <PageHeader title="Contact & support" description="Tell us what's going on. Include a booking reference if it's about a booking." />
      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <SectionCard>
          {!viewer ? (
            <div className="space-y-3">
              <h2 className="type-h3 text-ink">Sign in to send a request</h2>
              <p className="type-body-sm text-ink-secondary">We reply to the email on your account, and signing in lets us find your bookings quickly.</p>
              <Button asChild><Link to="/sign-in?redirect=%2Fsupport">Sign in</Link></Button>
            </div>
          ) : created ? (
            <div className="space-y-3 text-center">
              <CheckCircle size={40} weight="fill" className="mx-auto text-status-success" aria-hidden />
              <h2 className="type-h2 text-ink">Request received</h2>
              <p className="type-body text-ink-secondary">
                Reference <strong className="text-ink">{created.id}</strong>.{" "}
                {isDemoMode ? "Demo mode: this request is stored in your browser only and isn't sent to a real support team." : `We'll reply by email to ${viewer.email}.`}
              </p>
              {created.masked && <p className="type-body-sm text-ink-secondary">Phone numbers, emails and links in your message were hidden. We reply to your account email, so you don't need to include them.</p>}
              <Button variant="outline" onClick={() => { setCreated(null); setForm({ ...form, subject: "", message: "" }); }}>Send another request</Button>
            </div>
          ) : (
            <form onSubmit={submit} className="grid gap-4" noValidate>
              {isDemoMode && <NoticeBanner title="Demo mode">Requests are saved in this browser and not delivered to anyone.</NoticeBanner>}
              <Field id="sp-category" label="What is this about?">
                <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v as SupportCategory })}>
                  <SelectTrigger id="sp-category"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SUPPORT_CATEGORIES.map((value) => <SelectItem key={value} value={value}>{categoryLabels[value]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field id="sp-subject" label="Subject" required error={errors.subject}>
                <Input id="sp-subject" value={form.subject} maxLength={120} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
              </Field>
              <Field id="sp-booking" label="Booking reference" hint="Optional. Found on the booking page." error={errors.bookingId}>
                <Input id="sp-booking" value={form.bookingId} onChange={(e) => setForm({ ...form, bookingId: e.target.value })} />
              </Field>
              <Field id="sp-msg" label="Message" required error={errors.message} hint={`${form.message.trim().length} of ${MESSAGE_MAX} characters. Phone numbers and links are hidden before a booking is confirmed.`}>
                <Textarea id="sp-msg" rows={6} maxLength={MESSAGE_MAX} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
              </Field>
              <Button type="submit" className="sm:w-fit" loading={busy} disabled={!online}>Send request</Button>
              {!online && <p role="status" className="type-body-sm text-ink-secondary">You're offline. Your message stays here. Reconnect to send it.</p>}
              <p className="type-caption text-ink-secondary">You can send up to 5 requests a day.</p>
            </form>
          )}
        </SectionCard>
        <aside className="space-y-4">
          <SectionCard title="Urgent safety issue?">
            <p className="flex gap-2 type-body-sm text-ink-secondary"><ShieldWarning size={20} className="shrink-0 text-status-error" aria-hidden /> If anyone is in immediate danger, call 112 first, then tell us.</p>
          </SectionCard>
          <SectionCard title="Other ways to reach us">
            <ul className="space-y-2 type-body-sm text-ink-secondary">
              <li className="flex gap-2"><Envelope size={18} className="shrink-0" aria-hidden /> {siteConfig.supportEmail || "Support email will be published before launch."}</li>
              <li className="flex gap-2"><Scales size={18} className="shrink-0" aria-hidden /> <Link to="/legal/grievance" className="text-brand underline underline-offset-4 touch:inline-flex touch:min-h-11 touch:items-center">Grievance redressal</Link></li>
              <li className="flex gap-2"><Lifebuoy size={18} className="shrink-0" aria-hidden /> <Link to="/faq" className="text-brand underline underline-offset-4 touch:inline-flex touch:min-h-11 touch:items-center">Frequently asked questions</Link></li>
            </ul>
          </SectionCard>
          {supportTickets.length > 0 && (
            <SectionCard title="Your requests">
              <ul className="space-y-2 type-body-sm">
                {supportTickets.slice(0, 5).map((t) => (
                  <li key={t.id} className="flex justify-between gap-2"><span className="truncate text-ink">{t.subject}</span><code className="type-caption text-ink-secondary">{t.id}</code></li>
                ))}
              </ul>
            </SectionCard>
          )}
        </aside>
      </div>
    </main>
  );
}

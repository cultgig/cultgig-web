import { ShieldCheck } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { FIRST_BOOKING_GUIDE } from "@/domain/safety";
import { Link } from "@/lib/router";

/** Shown once, before a client's first payment. Dismissing it is stored on the server. */
export function FirstBookingGuide({ onDismiss }: { onDismiss: () => void }) {
  return (
    <section aria-labelledby="first-booking-guide" className="space-y-3 rounded-lg border border-line-subtle bg-brand-light-subtle p-4">
      <h3 id="first-booking-guide" className="flex items-center gap-2 type-h4 text-ink">
        <ShieldCheck size={18} className="text-brand" aria-hidden /> Before you pay for the first time
      </h3>
      <dl className="space-y-2 type-body-sm">
        {FIRST_BOOKING_GUIDE.map((item) => (
          <div key={item.title}>
            <dt className="font-semibold text-ink">{item.title}</dt>
            <dd className="text-ink-secondary">{item.body}</dd>
          </div>
        ))}
      </dl>
      <p className="type-caption text-ink-secondary">
        Never pay an artist outside Cultgig. <Link to="/safety" className="underline underline-offset-2">Read how to stay safe</Link>
      </p>
      <Button type="button" variant="outline" onClick={onDismiss}>Got it, continue to payment</Button>
    </section>
  );
}

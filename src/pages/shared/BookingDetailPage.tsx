import { REVIEW_TEXT_MAX } from "@/domain/reviews";
import { useEffect, useState } from "react";
import { ChatCircleText, CheckCircle, Circle, EnvelopeSimple, Flag, Lifebuoy, LockSimple, MapPin, MinusCircle, Phone, Star, XCircle } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ReportDialog } from "@/components/shared/ReportDialog";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { BookingStatusBadge, DemoBadge, PaymentStatusBadge } from "@/components/shared/StatusBadge";
import { DefinitionList, Field, PageHeader, RatingInput, RatingStars, SectionCard, UserAvatar } from "@/components/shared/primitives";
import { ErrorState, ListSkeleton, NotFoundState } from "@/components/shared/states";
import { DisputeForm } from "@/features/disputes/DisputeForm";
import { ArtistReply } from "@/features/reviews/ArtistReply";
import { canPayOnline, isDemoMode } from "@/config/env";
import { BOOKING_HAPPY_PATH, BOOKING_STATUS_LABELS, isOfferStage, nextBookingStep } from "@/domain/bookings";
import { ARTIST_CANCEL_WARNING, ARTIST_STRIKE_LIMIT, ARTIST_STRIKE_WINDOW_DAYS } from "@/domain/cancellation";
import { isDomainError } from "@/domain/errors";
import { formatPaise } from "@/domain/money";
import { artistPaymentLabel } from "@/domain/payments";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import type { Backend } from "@/services/backend";
import type { BookingCancellationPreview, BookingDetails } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { BookingLifecycleStatus } from "@/types/marketplace";
import { formatDate, formatRelative, formatTime24 } from "@/utils/format";

const TIMELINE_STEPS = BOOKING_HAPPY_PATH.filter((status) => !["inquiry", "proposal_received", "negotiating"].includes(status));

function Timeline({ booking }: { booking: BookingDetails }) {
  const reached = new Set(booking.timeline.map((entry) => entry.status));
  const terminal = booking.status === "cancelled" || booking.status === "disputed";
  const currentIndex = TIMELINE_STEPS.indexOf(booking.status);
  // Older records have no history, so anything before the current step counts as done.
  const isDone = (status: BookingLifecycleStatus, index: number) => reached.has(status) || index < currentIndex;
  const steps = TIMELINE_STEPS.filter((status, index) => !terminal || isDone(status, index));
  const closing = booking.timeline.filter((entry) => entry.status === booking.status).at(-1);

  return (
    <ol aria-label="Booking status timeline">
      {steps.map((status, index) => {
        const entry = booking.timeline.find((item) => item.status === status);
        const done = isDone(status, index);
        const current = booking.status === status;
        return (
          <li key={status} aria-current={current ? "step" : undefined} className="relative flex gap-3 pb-5 last:pb-0">
            {(index < steps.length - 1 || terminal) && <span className={cn("absolute bottom-0 left-[9px] top-5 w-px", done ? "bg-brand" : "bg-line-strong")} aria-hidden />}
            {done
              ? <CheckCircle size={20} weight="fill" className="relative shrink-0 text-brand" aria-hidden />
              : <Circle size={20} className={cn("relative shrink-0", current ? "text-brand" : "text-ink-muted")} aria-hidden />}
            <div className="-mt-0.5">
              <p className={cn("type-label", done || current ? "text-ink" : "text-ink-secondary")}>
                {BOOKING_STATUS_LABELS[status]}
                <span className="sr-only">{current ? " (current)" : done ? " (done)" : " (not yet)"}</span>
              </p>
              {entry && (
                <p className="type-caption text-ink-secondary">
                  {entry.actorName}, {formatRelative(entry.createdAt)}
                  {entry.note && <span className="block">{entry.note}</span>}
                </p>
              )}
            </div>
          </li>
        );
      })}
      {terminal && (
        <li aria-current="step" className="relative flex gap-3">
          <XCircle size={20} weight="fill" className="relative shrink-0 text-status-error" aria-hidden />
          <div className="-mt-0.5">
            <p className="type-label text-status-error">{BOOKING_STATUS_LABELS[booking.status]}</p>
            <p className="type-caption text-ink-secondary">{closing?.note || booking.cancellationReason}</p>
          </div>
        </li>
      )}
    </ol>
  );
}

function ReviewForm({ bookingId, artistName }: { bookingId: string; artistName: string }) {
  const { run } = useMarketplace();
  const [rating, setRating] = useState(0);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const submit = async () => {
    if (rating === 0) return setError("Choose a star rating.");
    if (text.trim().length < 20) return setError("Write at least 20 characters so your review is useful to other clients.");
    setError("");
    await run((b) => b.market.submitReview(bookingId, rating, text), { success: "Thanks, your review is published" });
  };
  return (
    <SectionCard title={`Review ${artistName}`} description="Only clients with a completed booking can leave a review. It appears on the artist's profile as a verified booking.">
      <div className="space-y-3">
        <RatingInput id="rate-overall" label="Rating" value={rating} onChange={setRating} />
        <Field
          id="review-text"
          label="Your review"
          hint="What was it like working with them? What should other clients know? Once submitted, a review can't be edited or deleted. After 24 hours, it's final."
        >
          <Textarea
            id="review-text"
            rows={4}
            minLength={20}
            maxLength={REVIEW_TEXT_MAX}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="What was it like working with them? What should other clients know?"
          />
          <p className="type-caption text-ink-secondary">{text.length}/{REVIEW_TEXT_MAX}</p>
        </Field>
        {error && <p role="alert" className="type-caption text-status-error">{error}</p>}
        <Button onClick={() => void submit()}>
          <Star aria-hidden /> Publish review
        </Button>
      </div>
    </SectionCard>
  );
}

function ContactCard({ booking }: { booking: BookingDetails }) {
  if (booking.status === "cancelled") return null;
  const { contact, otherPartyName } = booking;
  return (
    <SectionCard title="Contact details">
      {contact ? (
        <ul className="space-y-2 type-body-sm">
          <li className="flex items-center gap-2">
            <EnvelopeSimple size={16} className="shrink-0 text-ink-secondary" aria-hidden />
            <a href={`mailto:${contact.email}`} className="min-w-0 break-all text-brand underline underline-offset-2 touch:inline-flex touch:min-h-11 touch:min-w-11 touch:items-center">{contact.email}</a>
          </li>
          <li className="flex items-center gap-2">
            <Phone size={16} className="shrink-0 text-ink-secondary" aria-hidden />
            {contact.phone
              ? <a href={`tel:${contact.phone.replace(/[^\d+]/g, "")}`} className="text-brand underline underline-offset-2 touch:inline-flex touch:min-h-11 touch:min-w-11 touch:items-center">{contact.phone}</a>
              : <span className="text-ink-secondary">{otherPartyName} hasn't shared a phone number.</span>}
          </li>
        </ul>
      ) : (
        <p className="flex gap-2 type-body-sm text-ink-secondary">
          <LockSimple size={16} className="mt-0.5 shrink-0" aria-hidden />
          Email and phone appear here once the booking is confirmed.
        </p>
      )}
    </SectionCard>
  );
}

function BookingActionsCard({ booking, act }: { booking: BookingDetails; act: <T>(action: (backend: Backend) => Promise<T>, success: string) => Promise<void> }) {
  const { backend } = useMarketplace();
  const { actions, otherPartyName: other, viewerRole: role, status, id } = booking;
  const demoConfirm = isDemoMode && role === "client" && status === "awaiting_payment";
  const waitingForEventDay = role === "artist" && status === "confirmed" && !actions.markStarted && !actions.markCompleted;
  const [writing, setWriting] = useState<"open" | "respond" | null>(null);
  const [confirmingCompletion, setConfirmingCompletion] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [refundPreview, setRefundPreview] = useState<BookingCancellationPreview | null>(null);
  const [refundLoading, setRefundLoading] = useState(false);
  const [refundError, setRefundError] = useState("");
  useEffect(() => {
    setCancelDialogOpen(false);
    setRefundPreview(null);
    setRefundError("");
  }, [id]);
  const openCancelDialog = async () => {
    setRefundLoading(true);
    setRefundError("");
    try {
      const preview = await backend.market.previewCancellation(id);
      setRefundPreview(preview);
      setCancelDialogOpen(true);
    } catch {
      setRefundError("We couldn't calculate the refund. Try again before cancelling.");
    } finally {
      setRefundLoading(false);
    }
  };
  const paid = booking.paymentStatus === "paid";

  return (
    <SectionCard title="Actions">
      <div className="flex flex-col gap-2">
        {role === "client" && canPayOnline && status === "awaiting_payment" && (
          <Button asChild>
            <Link to={`/checkout/${id}`}>Pay now</Link>
          </Button>
        )}
        {role === "client" && booking.conversationId && status !== "cancelled" && (
          <Button asChild variant="outline">
            <Link to={`/messages/${booking.conversationId}`}><ChatCircleText aria-hidden /> Message artist</Link>
          </Button>
        )}
        {demoConfirm && (
          <ConfirmDialog
            trigger={<Button>Confirm without payment (demo)</Button>}
            title="Confirm this booking without payment?"
            description={<p>Demo mode only. The booking moves to “Confirmed” and the payment status records that <strong>no payment was collected</strong>. Nothing is charged.</p>}
            confirmLabel="Confirm (demo)"
            onConfirm={() => act((b) => b.market.confirmBookingWithoutPayment(id), "Booking confirmed (demo, unpaid)")}
          />
        )}
        {actions.markStarted && (
          <ConfirmDialog
            trigger={<Button variant={actions.markCompleted ? "outline" : "default"}>Mark event started</Button>}
            title="Mark the event started?"
            description={<p>The booking moves to “In progress” and {other} is told.</p>}
            confirmLabel="Mark event started"
            onConfirm={() => act((b) => b.market.markEventStarted(id), "Event marked as started")}
          />
        )}
        {actions.markCompleted && (
          <ConfirmDialog
            trigger={<Button>Mark event completed</Button>}
            title="Mark the event completed?"
            description={<p>{other} is asked to confirm. If there's no reply and no problem is reported, the booking completes automatically.</p>}
            confirmLabel="Mark event completed"
            onConfirm={() => act((b) => b.market.markEventCompleted(id), "Event marked as completed")}
          />
        )}
        {waitingForEventDay && (
          <p className="type-body-sm text-ink-secondary">You can mark the event started on {formatDate(booking.eventDate)}.</p>
        )}
        {actions.confirmCompletion && (
          <ConfirmDialog
            trigger={<Button>Confirm completion</Button>}
            title="Confirm the event is complete?"
            open={confirmingCompletion}
            onOpenChange={setConfirmingCompletion}
            description={
              <>
                <p>The booking moves to “Completed”. This starts the artist's 24-hour payout hold; payment is released after that hold.</p>
                <p>If you don't confirm, this completes automatically 72 hours after the event.</p>
                <Button
                  type="button"
                  variant="link"
                  className="h-auto p-0"
                  onClick={() => { setConfirmingCompletion(false); setWriting("open"); }}
                >
                  Something went wrong instead
                </Button>
              </>
            }
            confirmLabel="Confirm completion"
            onConfirm={() => act((b) => b.market.confirmCompletion(id), "Booking completed")}
          />
        )}
        {booking.problemReported ? (
          <p role="status" className="rounded-lg bg-surface-low p-3 type-body-sm text-ink-secondary">You've reported a problem with this booking.</p>
        ) : actions.reportProblem && !(actions.openDispute && actions.reportOpensDispute) && (
          <ConfirmDialog
            trigger={<Button variant="outline">Report a problem</Button>}
            title="Report a problem?"
            description={actions.reportOpensDispute
              ? <p>The booking is marked “Disputed” and stops moving forward while support reviews it. {other} is told.</p>
              : <p>Your note goes to Cultgig support. The booking doesn't change.</p>}
            confirmLabel="Report problem"
            requireReason={{
              label: "What happened?",
              maxLength: 500,
              hint: actions.reportOpensDispute ? undefined : "Shared with support only.",
            }}
            onConfirm={(reason) => act((b) => b.market.reportProblem(id, reason), "Problem reported")}
          />
        )}
        {(actions.openDispute || actions.respondDispute) && (writing
          ? <DisputeForm bookingId={id} mode={writing} onDone={async (send) => { await act(send, writing === "open" ? "Dispute raised" : "Added to the dispute"); setWriting(null); }} onClose={() => setWriting(null)} />
          : (
            <Button variant="outline" onClick={() => setWriting(actions.openDispute ? "open" : "respond")}>
              {actions.openDispute ? "Raise a dispute" : "Add your side of the dispute"}
            </Button>
          ))}
        {actions.cancel && (
          role === "artist" ? (
            <ConfirmDialog
              trigger={<Button variant="outline" className="text-status-error">Cancel booking</Button>}
              title="Cancel this booking?"
              description={<><p>{ARTIST_CANCEL_WARNING}</p><p>{other} is told and the date is released. You won't be paid for this booking.{!paid && " The client hasn't paid yet, so there's nothing to refund."} {ARTIST_STRIKE_LIMIT} strikes in {ARTIST_STRIKE_WINDOW_DAYS} days pause your profile for review.</p></>}
              confirmLabel="Cancel booking"
              destructive
              requireReason={{ label: "Reason", placeholder: "e.g. Venue closed for renovation", maxLength: 500 }}
              onConfirm={(reason) => act((b) => b.market.cancelBooking(id, reason), "Booking cancelled")}
            />
          ) : (
            <>
              {refundError && (
                <div role="alert" className="space-y-1">
                  <p className="type-caption text-status-error">{refundError}</p>
                  <Button type="button" variant="link" className="h-auto p-0" disabled={refundLoading} onClick={() => void openCancelDialog()}>Retry refund estimate</Button>
                </div>
              )}
              <ConfirmDialog
                open={cancelDialogOpen}
                onOpenChange={setCancelDialogOpen}
                title="Cancel this booking?"
                description={
                  <>
                    <p>{other} will be told and the date is released.</p>
                    {refundPreview && (
                      refundPreview.needsManualReview ? (
                        <p>A previous partial refund means Cultgig needs to review the remaining refund. No automatic refund will be issued immediately.</p>
                      ) : !refundPreview.paymentCollected ? (
                        <p>
                          You're cancelling {refundPreview.daysBeforeEvent} days before the event in the {refundPreview.band === "full" ? "full-refund" : refundPreview.band === "half" ? "half-refund" : "no-refund"} band.
                          {" "}No payment has been collected, so your refund is {formatPaise(0)}.
                        </p>
                      ) : (
                        <p>
                          You're cancelling {refundPreview.daysBeforeEvent} days before the event, so {refundPreview.band === "full" ? "the full agreed amount is refundable" : refundPreview.band === "half" ? "half the agreed amount is refundable" : "no refund is due"}.
                          {" "}You'll receive {formatPaise(refundPreview.refundPaise)}; the service fee is not refunded.
                        </p>
                      )
                    )}
                    {booking.cancellationTerms && <p>Agreed cancellation terms: “{booking.cancellationTerms}”.</p>}
                  </>
                }
                confirmLabel="Cancel booking"
                destructive
                requireReason={{ label: "Reason", placeholder: "e.g. Venue closed for renovation", maxLength: 500 }}
                {...(refundPreview?.requiresTypedConfirmation
                  ? { confirmationText: { value: "CANCEL", label: "Type CANCEL to continue" } }
                  : {})}
                onConfirm={(reason) => act((b) => b.market.cancelBooking(id, reason), "Booking cancelled")}
              />
              <Button
                type="button"
                variant="outline"
                className="text-status-error"
                disabled={refundLoading}
                onClick={() => void openCancelDialog()}
              >
                {refundLoading ? "Calculating refund…" : "Cancel booking"}
              </Button>
            </>
          )
        )}
        <Button asChild variant="ghost" className="justify-start">
          <Link to={`/support?booking=${id}`}>
            <Lifebuoy aria-hidden /> Get help with this booking
          </Link>
        </Button>
        <ReportDialog
          targetType="booking"
          targetId={id}
          targetLabel="this booking"
          trigger={<Button variant="ghost" className="justify-start"><Flag aria-hidden /> Report this booking</Button>}
        />
      </div>
    </SectionCard>
  );
}

type Loaded =
  | { id: string; state: "ready"; booking: BookingDetails }
  | { id: string; state: "missing" | "failed" };

export function BookingDetailPage({ bookingId }: { bookingId: string }) {
  const { backend, bookings, viewer, run, reviews } = useMarketplace();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [reloadId, setReloadId] = useState(0);
  const current = loaded?.id === bookingId ? loaded : null;
  const booking = current?.state === "ready" ? current.booking : null;
  usePageMeta(booking ? `Booking: ${booking.title}` : current?.state === "missing" ? "Booking not found" : "Booking");

  useEffect(() => {
    if (!viewer) return;
    let active = true;
    backend.market.getBooking(bookingId)
      .then((result) => { if (active) setLoaded({ id: bookingId, state: "ready", booking: result }); })
      .catch((error: unknown) => {
        if (!active) return;
        // Missing and not-yours look the same, so IDs can't be probed.
        const missing = isDomainError(error) && ["not_found", "forbidden", "invalid_input"].includes(error.code);
        setLoaded({ id: bookingId, state: missing ? "missing" : "failed" });
      });
    return () => { active = false; };
  }, [backend, bookingId, viewer, bookings, reloadId]);

  if (!viewer) return null;
  const listPath = (booking?.viewerRole ?? viewer.activeRole) === "artist" ? "/artist/bookings" : "/client/bookings";
  if (current?.state === "missing") {
    return <NotFoundState title="Booking not found" description="It may belong to a different account, or the link may be wrong." backTo={listPath} backLabel="All bookings" />;
  }
  if (current?.state === "failed") {
    return <ErrorState page title="We couldn't load this booking" description="Check your connection and try again." onRetry={() => { setLoaded(null); setReloadId((value) => value + 1); }} />;
  }
  if (!booking) return <ListSkeleton />;

  const { viewerRole: role, otherPartyName: other } = booking;
  const step = nextBookingStep(booking, role, new Date());
  const existingReview = reviews.find((review) => review.bookingId === booking.id);
  const canReview = role === "client" && booking.status === "completed" && !existingReview;
  const act = async <T,>(action: (b: Backend) => Promise<T>, success: string) => {
    await run(action, { success });
    setReloadId((value) => value + 1);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ to: listPath, label: "All bookings" }}
        title={booking.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <BookingStatusBadge status={booking.status} />{" "}
            <PaymentStatusBadge
              status={booking.paymentStatus}
              label={role === "artist" ? artistPaymentLabel(booking.paymentStatus, booking.status) : undefined}
            /> {booking.isSample && <DemoBadge />}
          </span>
        }
        actions={booking.conversationId && (
          <Button asChild variant="outline">
            <Link to={`/messages/${booking.conversationId}`}>
              <ChatCircleText aria-hidden /> Open conversation
            </Link>
          </Button>
        )}
      />

      <section aria-label="Next step" className="rounded-xl border border-brand/40 bg-brand-subtle p-5">
        <h2 className="type-h3 text-ink-strong">{step.title}</h2>
        <p className="type-body-sm text-ink-secondary">{step.detail}</p>
        {role === "client" && booking.status === "completion_pending" && (
          <p className="mt-2 type-body-sm text-ink-secondary">If you don't confirm, this completes automatically 72 hours after the event.</p>
        )}
        {canPayOnline && role === "client" && booking.status === "awaiting_payment" && (
          <Button asChild className="mt-3">
            <Link to={`/checkout/${booking.id}`}>Pay {formatPaise(booking.money.netPaise)}</Link>
          </Button>
        )}
      </section>

      {!canPayOnline && booking.status === "awaiting_payment" && (
        <NoticeBanner tone="warning" title="Online payment is switched off right now">
          {role === "client"
            ? "Nothing can be charged yet, and this booking stays unpaid until payment opens. Keep talking to the artist in Messages about the details, but don't send money outside Cultgig."
            : "The client can't pay through Cultgig yet. Your booking stays unpaid until payment opens, so don't start work on the strength of it."}
          {isDemoMode && role === "client" && " In demo mode you can confirm the booking without any payment to test the rest of the steps."}
        </NoticeBanner>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <SectionCard
            title={isOfferStage(booking.status) ? "Offered terms" : "Agreed terms"}
            description={booking.offerVersion ? `From offer v${booking.offerVersion}.` : "Nothing is agreed yet. Open the conversation to see the current offer."}
          >
            <DefinitionList
              items={[
                { label: "Event date", value: `${formatDate(booking.eventDate)}${booking.eventTime ? `, ${formatTime24(booking.eventTime)} IST` : ""}` },
                { label: "City", value: <span className="inline-flex items-center gap-1"><MapPin size={14} aria-hidden /> {booking.city}</span> },
                ...(booking.duration ? [{ label: "Duration", value: booking.duration }] : []),
                ...(booking.deliverables ? [{ label: "Deliverables", value: booking.deliverables }] : []),
                ...(booking.cancellationTerms ? [{ label: "Cancellation terms", value: booking.cancellationTerms }] : []),
                { label: "Booking reference", value: <code className="type-caption">{booking.id}</code> },
              ]}
            />
            {(booking.inclusions.length > 0 || booking.exclusions.length > 0) && (
              <div className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-2">
                <ul className="space-y-1">
                  {booking.inclusions.map((item) => (
                    <li key={item} className="flex gap-1.5 type-body-sm text-ink"><CheckCircle size={16} className="mt-0.5 shrink-0 text-status-success" aria-hidden /> {item}</li>
                  ))}
                </ul>
                <ul className="space-y-1">
                  {booking.exclusions.map((item) => (
                    <li key={item} className="flex gap-1.5 type-body-sm text-ink-secondary"><MinusCircle size={16} className="mt-0.5 shrink-0" aria-hidden /><span><span className="sr-only">Not included: </span>{item}</span></li>
                  ))}
                </ul>
              </div>
            )}
          </SectionCard>

          <SectionCard title="Timeline">
            <Timeline booking={booking} />
          </SectionCard>

          {canReview && <div id="booking-review"><ReviewForm bookingId={booking.id} artistName={other} /></div>}
          {existingReview && (
            <SectionCard title={role === "client" ? "Your review" : "Client's review"}>
              <RatingStars value={existingReview.ratings.overall} />
              <p className="mt-2 type-body text-ink-secondary">{existingReview.text}</p>
              {role === "client" && existingReview.text.includes("••••") && (
                <p className="mt-2 type-caption text-ink-secondary">Contact details were hidden to protect your privacy.</p>
              )}
              {role === "client" && <ArtistReply name={other} reply={existingReview.reply ?? ""} />}
            </SectionCard>
          )}
        </div>

        <aside className="space-y-4">
          <BookingActionsCard booking={booking} act={act} />
          <ContactCard booking={booking} />
          <SectionCard title="Payment">
            <div className="space-y-2 type-body-sm">
              <div className="flex justify-between"><span className="text-ink-secondary">Agreed amount</span><span className="tabular-nums text-ink">{formatPaise(booking.money.agreedPaise)}</span></div>
              <div className="flex justify-between"><span className="text-ink-secondary">{role === "client" ? "Platform fee" : "Cultgig commission"}</span><span className="tabular-nums text-ink">{formatPaise(booking.money.feePaise)}</span></div>
              <div className="flex justify-between"><span className="text-ink-secondary">{role === "client" ? "You pay" : "You receive"}</span><span className="font-semibold tabular-nums text-ink">{formatPaise(booking.money.netPaise)}</span></div>
              <div className="flex justify-between border-t border-line pt-2"><span className="text-ink-secondary">Status</span><PaymentStatusBadge status={booking.paymentStatus} /></div>
            </div>
            {role === "client" && booking.status === "awaiting_payment" && (
              <Button asChild variant="outline" className="mt-3 w-full">
                <Link to={`/checkout/${booking.id}`}>Checkout details</Link>
              </Button>
            )}
          </SectionCard>
          <SectionCard title={role === "client" ? "Artist" : "Client"}>
            <div className="flex items-center gap-3">
              <UserAvatar name={other} />
              <p className="type-label text-ink">{other}</p>
            </div>
            {role === "client" && booking.artistSlug && (
              <Button asChild variant="link" className="mt-1 px-0">
                <Link to={`/artists/${booking.artistSlug}`}>View artist profile</Link>
              </Button>
            )}
          </SectionCard>
        </aside>
      </div>
    </div>
  );
}

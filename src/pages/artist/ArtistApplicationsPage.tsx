import { useEffect, useRef, useState, type FormEvent } from "react";
import { ChatCircleText, FileText } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { ApplicationStatusBadge } from "@/components/shared/StatusBadge";
import { PageHeader } from "@/components/shared/primitives";
import { EmptyState, ErrorState, ListSkeleton } from "@/components/shared/states";
import { APPLICATION_STATUS_LABELS } from "@/domain/gigs";
import { INQUIRY_DECLINE_REASONS, INQUIRY_DECLINE_REASON_KEYS, isPastReplyTarget, type InquiryDeclineReason } from "@/domain/inquiries";
import { formatPaise } from "@/domain/money";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link, useRouter } from "@/lib/router";
import type { ApplicationPage, ArtistInquiry, InquiryResponseInput, MyApplication } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { ApplicationStatus } from "@/types/marketplace";
import { formatDate, formatRelative } from "@/utils/format";

type ApplicationTab = ApplicationStatus | "inquiries";
const TABS: ApplicationStatus[] = ["submitted", "shortlisted", "in_negotiation", "accepted", "declined", "withdrawn"];

function timeRemaining(expiresAt: string): string {
  const minutes = Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 60_000));
  if (minutes === 0) return "Expired";
  if (minutes < 60) return `${minutes} min left`;
  const hours = Math.ceil(minutes / 60);
  return hours < 24 ? `${hours} h left` : `${Math.ceil(hours / 24)} days left`;
}

function InquiryCard({
  inquiry,
  replySpeed,
  onRespond,
}: {
  inquiry: ArtistInquiry;
  replySpeed?: "within_1_hour" | "same_day" | "next_day";
  onRespond: (input: InquiryResponseInput) => Promise<boolean>;
}) {
  const [action, setAction] = useState<InquiryResponseInput["kind"] | null>(null);
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [declineReason, setDeclineReason] = useState<InquiryDeclineReason>("not_a_fit");
  const [saving, setSaving] = useState(false);
  const needsReply = isPastReplyTarget(inquiry.createdAt, replySpeed);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!action || saving) return;
    let response: InquiryResponseInput;
    if (action === "send_offer") {
      const parsedAmount = Number(amount);
      if (!Number.isFinite(parsedAmount) || parsedAmount < 100) return;
      response = { inquiryId: inquiry.id, kind: action, amountPaise: Math.round(parsedAmount * 100), message };
    } else if (action === "decline") {
      response = { inquiryId: inquiry.id, kind: action, message, declineReason };
    } else {
      response = { inquiryId: inquiry.id, kind: action, message };
    }
    setSaving(true);
    const saved = await onRespond(response);
    setSaving(false);
    if (saved) {
      setAction(null);
      setMessage("");
      setAmount("");
    }
  };

  return (
    <article className="rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="type-h4 text-ink">{inquiry.eventTitle}</h3>
          <p className="type-caption text-ink-secondary">
            {inquiry.clientDisplayName} · {inquiry.eventType} · {formatDate(inquiry.eventDate)}{inquiry.eventTime ? ` at ${inquiry.eventTime}` : ""}
          </p>
        </div>
        <span className="rounded-full bg-surface-low px-3 py-1 type-caption text-ink-secondary" aria-label={`Inquiry ${timeRemaining(inquiry.expiresAt)}`}>
          {timeRemaining(inquiry.expiresAt)}
        </span>
      </div>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <div><dt className="type-caption text-ink-secondary">Location</dt><dd className="text-ink">{inquiry.city}{inquiry.venue ? ` · ${inquiry.venue}` : ""}</dd></div>
        <div><dt className="type-caption text-ink-secondary">Duration</dt><dd className="text-ink">{inquiry.duration || "Not specified"}</dd></div>
        <div><dt className="type-caption text-ink-secondary">Budget</dt><dd className="text-ink">{inquiry.budgetPaise === null ? "Not specified" : `Around ${formatPaise(inquiry.budgetPaise)}`}</dd></div>
        <div><dt className="type-caption text-ink-secondary">Received</dt><dd className="text-ink">{formatRelative(inquiry.createdAt)}</dd></div>
      </dl>
      {inquiry.requirements && <p className="mt-3 type-body-sm text-ink-secondary">{inquiry.requirements}</p>}
      <blockquote className="mt-3 rounded-lg bg-surface-low p-3 type-body-sm text-ink">{inquiry.message}</blockquote>
      {needsReply && <p className="mt-3 rounded-lg border border-brand/40 bg-brand/5 p-3 type-body-sm text-ink" role="status">Reply-time nudge: this inquiry is older than your selected reply target.</p>}

      {action ? (
        <form className="mt-4 space-y-3 border-t border-line pt-4" onSubmit={(event) => void submit(event)}>
          {action === "send_offer" && (
            <label className="block space-y-1 text-sm font-medium text-ink">
              Offer amount (₹)
              <input
                className="h-11 w-full rounded-lg border border-line bg-surface px-3"
                inputMode="decimal"
                min="100"
                step="0.01"
                type="number"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                required
              />
            </label>
          )}
          {action === "send_offer" && !inquiry.eventTime && (
            <p className="type-caption text-ink-secondary">Ask the client for a start time before sending an offer.</p>
          )}
          {action === "decline" && (
            <label className="block space-y-1 text-sm font-medium text-ink">
              Reason
              <select className="h-11 w-full rounded-lg border border-line bg-surface px-3" value={declineReason} onChange={(event) => setDeclineReason(event.target.value as InquiryDeclineReason)}>
                {INQUIRY_DECLINE_REASON_KEYS.map((reason) => <option key={reason} value={reason}>{INQUIRY_DECLINE_REASONS[reason]}</option>)}
              </select>
            </label>
          )}
          <label className="block space-y-1 text-sm font-medium text-ink">
            {action === "send_offer" ? "Message with your offer" : action === "ask_question" ? "Your question" : "Message to the client"}
            <textarea className="min-h-24 w-full rounded-lg border border-line bg-surface p-3" maxLength={2000} value={message} onChange={(event) => setMessage(event.target.value)} required />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={saving || !message.trim() || (action === "send_offer" && (!inquiry.eventTime || Number(amount) < 100))}>
              {saving ? "Sending…" : action === "send_offer" ? "Send offer" : action === "ask_question" ? "Send question" : "Decline inquiry"}
            </Button>
            <Button type="button" variant="outline" disabled={saving} onClick={() => setAction(null)}>Cancel</Button>
          </div>
        </form>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4">
          <Button size="sm" onClick={() => setAction("send_offer")}>Send offer</Button>
          <Button size="sm" variant="outline" onClick={() => setAction("ask_question")}>Ask a question</Button>
          <Button size="sm" variant="outline" onClick={() => setAction("decline")}>Decline</Button>
        </div>
      )}
    </article>
  );
}

const EMPTY_COPY: Record<ApplicationStatus, { title: string; description: string }> = {
  submitted: { title: "Nothing waiting for a reply", description: "Applications you send appear here until the client responds." },
  shortlisted: { title: "No shortlists yet", description: "When a client shortlists you, the application moves here." },
  in_negotiation: { title: "Nothing in negotiation", description: "Applications you're discussing terms on appear here." },
  accepted: { title: "No accepted applications yet", description: "Once an offer is accepted, you'll find it here." },
  declined: { title: "No declined applications", description: "Applications a client turns down appear here." },
  withdrawn: { title: "Nothing withdrawn", description: "Applications you pull back appear here." },
};

export default function ArtistApplicationsPage() {
  usePageMeta("My applications");
  const { backend, run, myArtistProfile } = useMarketplace();
  const { query } = useRouter();
  const [tab, setTab] = useState<ApplicationTab>(() => query.get("tab") === "inquiries" ? "inquiries" : "submitted");
  const [page, setPage] = useState<ApplicationPage | null>(null);
  const [inquiries, setInquiries] = useState<ArtistInquiry[] | null>(null);
  const [inquiryFailed, setInquiryFailed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reloadId, setReloadId] = useState(0);
  const activeTab = useRef<ApplicationTab>(tab);

  useEffect(() => {
    if (query.get("tab") === "inquiries") setTab("inquiries");
  }, [query]);

  useEffect(() => {
    let active = true;
    activeTab.current = tab;
    if (tab === "inquiries") {
      setPage(null);
      setInquiries(null);
      setInquiryFailed(false);
      backend.market.listMyInquiries()
        .then((result) => { if (active) setInquiries(result); })
        .catch(() => { if (active) setInquiryFailed(true); });
      return () => { active = false; };
    }
    setInquiries(null);
    setPage(null);
    setFailed(false);
    backend.market.listMyApplications({ status: tab })
      .then((result) => { if (active) setPage(result); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [backend, tab, reloadId]);

  // Counts survive a tab change so the labels don't flicker while the next list loads.
  const [counts, setCounts] = useState<ApplicationPage["counts"] | null>(null);
  useEffect(() => { if (page) setCounts(page.counts); }, [page]);

  const loadMore = async () => {
    if (tab === "inquiries") return;
    if (!page?.nextCursor) return;
    setLoadingMore(true);
    const requested = tab;
    const next = await run((b) => b.market.listMyApplications({ status: requested, cursor: page.nextCursor! }));
    if (next && activeTab.current === requested) setPage({ ...next, items: [...page.items, ...next.items] });
    setLoadingMore(false);
  };

  const withdraw = async (application: MyApplication) => {
    await run((b) => b.market.withdrawApplication(application.id).then(() => true), { success: "Application withdrawn" });
    setReloadId((value) => value + 1);
  };

  const respond = async (input: InquiryResponseInput): Promise<boolean> => {
    const result = await run((b) => b.market.respondToInquiry(input), {
      success: input.kind === "send_offer" ? "Offer sent" : input.kind === "decline" ? "Inquiry declined" : "Question sent",
    });
    if (!result) return false;
    setReloadId((value) => value + 1);
    return true;
  };

  return (
    <div className="space-y-6">
      <PageHeader title="My applications" description="Track every gig you've applied to." actions={<Button asChild><Link to="/artist/gigs">Find more gigs</Link></Button>} />
      <Tabs value={tab} onValueChange={(value) => setTab(value as ApplicationTab)}>
        <TabsList className="w-full justify-start overflow-x-auto">
          {TABS.map((status) => (
            <TabsTrigger key={status} value={status}>
              {APPLICATION_STATUS_LABELS[status]}{counts ? ` (${counts[status]})` : ""}
            </TabsTrigger>
          ))}
          <TabsTrigger value="inquiries">Inquiries{inquiries ? ` (${inquiries.length})` : ""}</TabsTrigger>
        </TabsList>
        {tab === "inquiries" ? (
          <TabsContent value="inquiries" className="mt-4 space-y-3">
            {inquiryFailed ? (
              <ErrorState title="We couldn't load your inquiries" description="Check your connection and try again." onRetry={() => setReloadId((value) => value + 1)} />
            ) : !inquiries ? (
              <ListSkeleton />
            ) : inquiries.length ? (
              <ul className="space-y-3">
                {inquiries.map((inquiry) => <li key={inquiry.id}><InquiryCard inquiry={inquiry} replySpeed={myArtistProfile?.replySpeed} onRespond={respond} /></li>)}
              </ul>
            ) : (
              <EmptyState icon={ChatCircleText} title="No direct inquiries yet" description="When a client contacts you from your profile, their event details and message will appear here." />
            )}
          </TabsContent>
        ) : <TabsContent value={tab} className="mt-4 space-y-3">
          {failed ? (
            <ErrorState title="We couldn't load your applications" description="Check your connection and try again." onRetry={() => setReloadId((value) => value + 1)} />
          ) : !page ? (
            <ListSkeleton />
          ) : page.items.length ? (
            <>
              <ul className="space-y-3">
                {page.items.map((application) => (
                  <li key={application.id} className="rounded-xl border border-line bg-surface p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        {application.gig
                          ? <Link to={`/artist/gigs/${application.gigId}`} className="type-h4 text-ink hover:text-brand">{application.gig.title}</Link>
                          : <p className="type-h4 text-ink">Gig no longer available</p>}
                        <p className="type-caption text-ink-secondary">
                          {application.gig ? `${application.gig.clientDisplayName} · ${formatDate(application.gig.eventDate)} · ${application.gig.city}` : "The client removed this gig."}
                        </p>
                      </div>
                      <ApplicationStatusBadge status={application.status} />
                    </div>
                    <p className="mt-2 line-clamp-2 type-body-sm text-ink-secondary">{application.coverNote}</p>
                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
                      <div className="mr-auto">
                        <p className="type-label tabular-nums text-ink">Quote {formatPaise(application.quotePaise)}</p>
                        <p className="type-caption text-ink-secondary">Last activity: {formatRelative(application.lastActivityAt)}</p>
                      </div>
                      {application.conversationId && (
                        <Button asChild size="sm">
                          <Link to={`/messages/${application.conversationId}`}><ChatCircleText aria-hidden /> Open chat</Link>
                        </Button>
                      )}
                      {application.canWithdraw && (
                        <ConfirmDialog
                          trigger={<Button size="sm" variant="outline">Withdraw</Button>}
                          title="Withdraw this application?"
                          description="Your pending offer is closed and the client is told. You can't apply to this gig again."
                          confirmLabel="Withdraw application"
                          destructive
                          onConfirm={() => void withdraw(application)}
                        />
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {page.nextCursor && (
                <div className="flex justify-center">
                  <Button variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>{loadingMore ? "Loading…" : "Load more applications"}</Button>
                </div>
              )}
            </>
          ) : (
            <EmptyState icon={FileText} {...EMPTY_COPY[tab]} action={{ label: "Discover gigs", to: "/artist/gigs" }} />
          )}
        </TabsContent>}
      </Tabs>
    </div>
  );
}

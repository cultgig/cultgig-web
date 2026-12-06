import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  ArrowLeft,
  CalendarCheck,
  ChatCircleText,
  DotsThreeVertical,
  Flag,
  HandCoins,
  Info,
  MagnifyingGlass,
  PaperPlaneRight,
  Prohibit,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { DIVERSION_FLAG, DIVERSION_WARNING } from "@/domain/safety";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { OfferTimeline } from "@/components/marketplace/OfferTimeline";
import { AcceptOfferDialog } from "@/components/marketplace/AcceptOfferDialog";
import { ProposalComposer } from "@/components/messaging/ProposalComposer";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { ReportDialog } from "@/components/shared/ReportDialog";
import { MediaUploader } from "@/components/shared/MediaUploader";
import { DemoBadge, ToneBadge } from "@/components/shared/StatusBadge";
import { UserAvatar } from "@/components/shared/primitives";
import { EmptyState, ErrorState, NotFoundState, PageSkeleton } from "@/components/shared/states";
import { categoryLabel } from "@/data/categories";
import { formatPaise } from "@/domain/money";
import { currentPendingProposal, isProposalExpired, latestProposal, MAX_PROPOSAL_ROUNDS, negotiationStage, participantRole } from "@/domain/proposals";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link, useRouter } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useMarketplace } from "@/state/MarketplaceContext";
import { usePollQuery } from "@/services/queries/usePollQuery";
import { useConversationList } from "@/services/queries";
import type { ChatConversationListItem } from "@/services/backend/types";
import type { ChatMessage, ConversationThread, ProposalVersion } from "@/types/marketplace";
import { formatDate, formatRelative, formatTime24, todayDateOnly } from "@/utils/format";

const stageLabel = { inquiry: "Inquiry", proposal_received: "Proposal received", negotiating: "Negotiating", offer_accepted: "Offer accepted" } as const;
const stageTone = { inquiry: "neutral", proposal_received: "info", negotiating: "info", offer_accepted: "success" } as const;
type DisplayMessage = ChatMessage & { deliveryStatus?: "sending" | "sent" | "failed" };

function ConversationList({
  conversations,
  threads,
  activeId,
  viewerId,
  isClient,
  isLoading,
  isError,
  retry,
}: {
  conversations: ChatConversationListItem[];
  threads: ConversationThread[];
  activeId?: string;
  viewerId: string;
  isClient: boolean;
  isLoading: boolean;
  isError: boolean;
  retry: () => void;
}) {
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "unread" | "bookings" | "inquiries" | "action">("all");
  const threadsById = new Map(threads.map((thread) => [thread.id, thread]));
  const filters = isClient
    ? ["all", "unread", "bookings", "inquiries"] as const
    : ["all", "unread", "action"] as const;
  useEffect(() => setFilter("all"), [isClient]);
  const filtered = conversations.filter((conversation) => {
    const matches = !q || `${conversation.otherParticipant.name} ${conversation.subject} ${conversation.lastMessagePreview}`.toLowerCase().includes(q.toLowerCase());
    if (!matches) return false;
    if (filter === "unread") return conversation.unreadCount > 0;
    if (filter === "bookings") return conversation.context.type === "booking";
    if (filter === "inquiries") return conversation.context.type === "inquiry";
    if (filter === "action") {
      return threadsById.get(conversation.id)?.proposals.some(
        (proposal) => proposal.status === "pending" && proposal.proposedByUserId !== viewerId,
      ) ?? false;
    }
    return true;
  });
  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-line p-3">
        <div className="relative">
          <MagnifyingGlass size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-secondary" aria-hidden />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search conversations" aria-label="Search conversations" className="h-9 pl-9" />
        </div>
        <div className="flex gap-1" role="group" aria-label="Filter conversations">
          {filters.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn("rounded-full px-3 py-1 touch:min-h-11 touch:min-w-11 type-label-sm", filter === f ? "bg-brand-subtle text-brand" : "text-ink-secondary hover:bg-surface-low")}
            >
              {f === "all" ? "All" : f === "unread" ? "Unread" : f === "bookings" ? "Bookings" : f === "inquiries" ? "Inquiries" : "Needs response"}
            </button>
          ))}
        </div>
      </div>
      {isError ? (
        <div className="p-3"><ErrorState title="Messages couldn't load" onRetry={retry} /></div>
      ) : isLoading ? (
        <div className="p-3"><PageSkeleton rows={5} /></div>
      ) : (
        <ul className="flex-1 overflow-y-auto" aria-label="Conversations">
          {filtered.length === 0 && <li className="p-6 text-center type-body-sm text-ink-secondary">{q || filter !== "all" ? "No conversations match." : "No conversations yet."}</li>}
          {filtered.map((conversation) => {
          const other = conversation.otherParticipant.name;
          const unread = conversation.unreadCount;
          const needsResponse = threadsById.get(conversation.id)?.proposals.some(
            (proposal) => proposal.status === "pending" && proposal.proposedByUserId !== viewerId,
          ) ?? false;
          const contextLabel = conversation.context.type === "booking" ? "Booking" : conversation.context.type === "inquiry" ? "Inquiry" : "Gig";
          return (
            <li key={conversation.id}>
              <Link
                to={`/messages/${conversation.id}`}
                aria-current={conversation.id === activeId ? "true" : undefined}
                className={cn("flex gap-3 border-b border-line px-3 py-3 hover:bg-surface-low", conversation.id === activeId && "bg-brand-subtle hover:bg-brand-subtle")}
              >
                <UserAvatar name={other} src={conversation.otherParticipant.avatarUrl || undefined} className="size-10" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className={cn("truncate type-body", unread ? "font-semibold text-ink" : "font-medium text-ink")}>{other}</p>
                    {conversation.lastMessageAt && <span className="shrink-0 type-metadata text-ink-secondary">{formatRelative(conversation.lastMessageAt)}</span>}
                  </div>
                  <p className="truncate type-caption text-ink-secondary">{contextLabel} · {conversation.subject}</p>
                  <div className="mt-0.5 flex items-center gap-2">
                    <p className={cn("min-w-0 flex-1 truncate type-body-sm", unread ? "text-ink" : "text-ink-secondary")}>
                      {conversation.lastMessagePreview || "No messages yet"}
                    </p>
                    {needsResponse && <span className="shrink-0 rounded-full bg-status-warning-soft px-1.5 type-metadata text-status-warning">Offer</span>}
                    {unread > 0 && (
                      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-brand text-micro font-semibold text-ink-inverse">
                        {unread}
                        <span className="sr-only"> unread</span>
                      </span>
                    )}
                  </div>
                </div>
              </Link>
            </li>
          );
          })}
        </ul>
      )}
    </div>
  );
}

function ThreadView({ thread, openOfferOnMount = false }: { thread: ConversationThread; openOfferOnMount?: boolean }) {
  const { viewer, run, bookings, backend } = useMarketplace();
  const { navigate } = useRouter();
  const [body, setBody] = useState("");
  const [messages, setMessages] = useState<DisplayMessage[]>(thread.messages);
  const [lastActivity, setLastActivity] = useState(Date.now());
  const [focused, setFocused] = useState(() => document.hasFocus());
  const [idle, setIdle] = useState(false);
  const cursorRef = useRef<string | null>(null);
  const [attachments, setAttachments] = useState<{ publicId: string; url: string; kind: "image" }[]>([]);
  const [composer, setComposer] = useState<{ open: boolean; basis: ProposalVersion | null }>({ open: false, basis: null });
  const [proposalDateAvailable, setProposalDateAvailable] = useState<{ date: string; available: boolean } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollRef = useRef(true);
  const viewerId = viewer!.id;
  const role = participantRole(thread, viewerId)!;
  const otherName = role === "client" ? thread.artistName : thread.clientName;
  const otherUserId = role === "client" ? thread.artistUserId : thread.clientUserId;
  const pending = currentPendingProposal(thread);
  const latest = latestProposal(thread);
  const stage = negotiationStage(thread);
  const linkedBooking = thread.bookingId ? bookings.find((b) => b.id === thread.bookingId) : undefined;
  const booking = linkedBooking && ["offer_accepted", "awaiting_payment", "confirmed", "in_progress", "completion_pending", "completed", "cancelled", "disputed"].includes(linkedBooking.status)
    ? linkedBooking
    : undefined;
  const sorted = [...thread.proposals].sort((a, b) => b.version - a.version);
  const history = sorted.filter((p) => p.id !== pending?.id);
  const today = todayDateOnly();
  const roundsExhausted = thread.proposals.length >= MAX_PROPOSAL_ROUNDS;
  useEffect(() => {
    if (!openOfferOnMount) return;
    setComposer({ open: true, basis: latest });
    navigate(`/messages/${thread.id}`, { replace: true });
  }, [latest, navigate, openOfferOnMount, thread.id]);
  const dateUnavailable = Boolean(
    pending
    && proposalDateAvailable?.date === pending.eventDate
    && !proposalDateAvailable.available,
  );

  const updateActivity = () => setLastActivity(Date.now());
  const [pollFailed, setPollFailed] = useState(false);
  const pollMessages = useCallback(async () => {
    const page = await backend.market.getMessages(thread.id, cursorRef.current ?? undefined, 50).catch((error: unknown) => {
      setPollFailed(true);
      throw error;
    });
    setPollFailed(false);
    if (page.items.length) {
      cursorRef.current = page.nextCursor;
      setMessages((current) => {
        const known = new Set(current.map((message) => message.id));
        return [...current, ...page.items.filter((message) => !known.has(message.id))];
      });
    }
  }, [backend, thread.id]);
  usePollQuery(["chat-messages", viewerId, thread.id], pollMessages, idle ? 15_000 : 5_000, { enabled: focused });

  useEffect(() => {
    void pollMessages().catch((error: unknown) => {
      console.error("Failed to load conversation messages", error);
    });
  }, [pollMessages]);

  useEffect(() => {
    if (!pending || pending.status !== "pending") {
      setProposalDateAvailable(null);
      return;
    }
    let active = true;
    setProposalDateAvailable(null);
    void backend.market.getPublicAvailability(thread.artistSlug, pending.eventDate, pending.eventDate)
      .then((result) => {
        if (active) setProposalDateAvailable(result.dates[0] ?? { date: pending.eventDate, available: false });
      })
      .catch((error: unknown) => {
        console.error("Failed to check offer date availability", error);
      });
    return () => { active = false; };
  }, [backend, pending?.eventDate, pending?.id, thread.artistSlug]);

  useEffect(() => {
    setIdle(false);
    const timer = window.setTimeout(() => setIdle(true), Math.max(0, 120_000 - (Date.now() - lastActivity)));
    return () => window.clearTimeout(timer);
  }, [lastActivity]);

  useEffect(() => {
    const onFocus = () => setFocused(true);
    const onBlur = () => setFocused(false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void backend.market.markConversationRead(thread.id).catch((error: unknown) => {
        console.error("Failed to mark conversation as read", error);
      });
    }, 5_000);
    return () => window.clearTimeout(timer);
  }, [backend, thread.id, messages.length]);

  useEffect(() => {
    if (shouldAutoScrollRef.current) endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  const sendText = async (text: string, pendingAttachments: typeof attachments, retryId?: string) => {
    const trimmed = text.trim();
    if (!trimmed && pendingAttachments.length === 0) return;
    const optimisticId = retryId ?? `sending-${Date.now()}`;
    const optimistic: DisplayMessage = {
      id: optimisticId,
      conversationId: thread.id,
      senderUserId: viewerId,
      senderRole: role,
      senderName: viewer!.displayName,
      body: trimmed || "[Image]",
      ...(pendingAttachments.length ? { attachments: pendingAttachments } : {}),
      proposalId: null,
      createdAt: new Date().toISOString(),
      deliveryStatus: "sending",
    };
    if (retryId) {
      setMessages((current) => current.map((message) => message.id === retryId ? optimistic : message));
    } else {
      setMessages((current) => [...current, optimistic]);
    }
    updateActivity();
    const sent = await run((b) => b.market.sendMessage(thread.id, trimmed, pendingAttachments));
    if (sent) {
      const sentMessage: DisplayMessage = { ...sent, deliveryStatus: "sent" };
      setMessages((current) => [
        ...current.filter((message) => message.id !== optimisticId && message.id !== sent.id),
        sentMessage,
      ].sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
      cursorRef.current = sent.id;
    } else {
      setMessages((current) => current.map((message) =>
        message.id === optimisticId ? { ...message, deliveryStatus: "failed" } : message,
      ));
    }
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const text = body;
    const pendingAttachments = attachments;
    if (!text.trim() && pendingAttachments.length === 0) return;
    setBody("");
    setAttachments([]);
    await sendText(text, pendingAttachments);
  };

  const respond = async (p: ProposalVersion, response: "accept" | "reject", reason?: string) => {
    const result = await run((b) => b.market.respondToProposal(thread.id, p.id, p.version, response, reason), {
      success: response === "accept" ? `Proposal v${p.version} accepted, booking created` : `Proposal v${p.version} declined`,
    });
    // The client's next step is paying; the artist's is the booking.
    if (response === "accept" && result) navigate(role === "client" ? `/checkout/${result}` : `/bookings/${result}`);
  };

  const pendingIsMine = pending?.proposedByUserId === viewerId;
  const pendingExpired = pending ? isProposalExpired(pending, today, new Date()) : false;
  const previousOf = (p: ProposalVersion) => thread.proposals.find((x) => x.version === p.version - 1) ?? null;

  const pendingActions = pending ? (
                pendingIsMine ? (
                  <>
                    <p className="mr-auto self-center type-body-sm text-ink-secondary">Waiting for {otherName} to respond.</p>
                    {!roundsExhausted && (
                      <ConfirmDialog
                        trigger={<Button variant="outline" size="sm">Withdraw</Button>}
                        title={`Withdraw Proposal v${pending.version}?`}
                        description="It stays in the history as withdrawn. You can send a new version afterwards."
                        confirmLabel="Withdraw offer"
                        onConfirm={() => run((b) => b.market.withdrawProposal(thread.id, pending.id), { success: "Offer withdrawn" })}
                      />
                    )}
                  </>
                ) : pendingExpired ? (
                  <>
                    <p className="mr-auto self-center type-body-sm text-status-warning">
                      This offer expired on {formatDate(pending.validUntil)}.
                      {roundsExhausted ? " The final offer can't be renewed." : " Ask for a renewed offer."}
                    </p>
                    {!roundsExhausted && <Button size="sm" onClick={() => setComposer({ open: true, basis: pending })}>Counter-offer</Button>}
                  </>
                ) : (
                  <>
                    {dateUnavailable && (
                      <p role="alert" className="mr-auto self-center type-body-sm text-status-error">
                        This date is no longer available. Ask for another date before accepting.
                      </p>
                    )}
                    <AcceptOfferDialog
                      proposal={pending}
                      viewerRole={role}
                      trigger={<Button size="sm" disabled={dateUnavailable}>Accept v{pending.version}</Button>}
                      onAccept={() => respond(pending, "accept")}
                    />
                    {!roundsExhausted && (
                      <Button size="sm" variant="outline" onClick={() => setComposer({ open: true, basis: pending })}>
                        Counter-offer
                      </Button>
                    )}
                    <ConfirmDialog
                      trigger={<Button size="sm" variant="ghost">Decline</Button>}
                      title={`Decline Proposal v${pending.version}?`}
                      description="It stays in the history as declined, with your reason. Either of you can send a new offer afterwards."
                      confirmLabel="Decline offer"
                      destructive
                      requireReason={{ label: "Why are you declining?", placeholder: "For example: the price is above my budget.", hint: "The other person will see this. Keep phone numbers and emails out until you've booked.", maxLength: 300 }}
                      onConfirm={(reason) => respond(pending, "reject", reason)}
                    />
                  </>
                )
  ) : null;

  return (
    <div className="flex h-full min-w-0 flex-col">
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-line px-3 py-3 sm:px-4">
        <Button asChild variant="ghost" size="icon" className="lg:hidden">
          <Link to="/messages" aria-label="Back to conversations">
            <ArrowLeft aria-hidden />
          </Link>
        </Button>
        <UserAvatar name={otherName} className="hidden size-10 sm:flex" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="truncate type-h4 text-ink">{otherName}</h2>
            <ToneBadge tone={stageTone[stage]} label={stageLabel[stage]} />
            {thread.isSample && <DemoBadge />}
          </div>
          <p className="truncate type-caption text-ink-secondary">
            {thread.subject}<span className="hidden sm:inline">, {categoryLabel(thread.category)}, {thread.city}</span>
          </p>
        </div>
        <div className="flex items-center gap-1">
          {booking && (
            <Button asChild variant="outline" size="sm" className="hidden sm:inline-flex">
              <Link to={`/bookings/${booking.id}`}>
                <CalendarCheck aria-hidden /> View booking
              </Link>
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Conversation options">
                <DotsThreeVertical size={20} aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {role === "client" && (
                <DropdownMenuItem asChild>
                  <Link to={`/artists/${thread.artistSlug}`}>View artist profile</Link>
                </DropdownMenuItem>
              )}
              {thread.gigId && (
                <DropdownMenuItem asChild>
                  <Link to={role === "client" ? `/client/gigs/${thread.gigId}` : `/artist/gigs/${thread.gigId}`}>View gig</Link>
                </DropdownMenuItem>
              )}
              {booking && (
                <DropdownMenuItem asChild>
                  <Link to={`/bookings/${booking.id}`}>View booking</Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void run((b) => b.market.blockConversation(thread.id), { success: `${otherName} is blocked in this conversation.` })}>
                <Prohibit aria-hidden /> Block {otherName}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <ReportDialog targetType="user" targetId={otherUserId} targetLabel={otherName} trigger={<Button variant="ghost" size="icon" aria-label={`Report ${otherName}`}><Flag aria-hidden /></Button>} />
        </div>
      </div>

      {!thread.contactsUnlocked ? (
        <div className="flex items-start gap-2 border-b border-line bg-surface-low px-4 py-3 type-body-sm text-ink-secondary">
          <Info size={18} className="mt-0.5 shrink-0" aria-hidden />
          <div>
            <span>{role === "client" ? "Phone numbers and emails stay hidden until you confirm a booking. This keeps your payment protected." : "Contact details stay hidden until the booking is confirmed."}{" "}</span>
            <Popover>
              <PopoverTrigger className="relative text-brand underline underline-offset-2 after:absolute after:-inset-x-2 after:-inset-y-3">Why?</PopoverTrigger>
              <PopoverContent className="type-body-sm">
                Keeping contact details in Cultgig protects both sides and helps us support your booking. You can still share event details and attachments here.
              </PopoverContent>
            </Popover>
          </div>
        </div>
      ) : thread.otherContactPhone ? (
        <p className="border-b border-line bg-surface-low px-4 py-2 type-body-sm text-ink-secondary">
          Booking confirmed · Contact phone: <a className="text-brand underline touch:inline-flex touch:min-h-11 touch:min-w-11 touch:items-center" href={`tel:${thread.otherContactPhone}`}>{thread.otherContactPhone}</a>
        </p>
      ) : null}

      <div
        ref={messageListRef}
        onScroll={() => {
          const element = messageListRef.current;
          if (element) shouldAutoScrollRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 120;
        }}
        onPointerDown={updateActivity}
        onKeyDown={updateActivity}
        className="flex-1 space-y-4 overflow-y-auto px-3 py-4 sm:px-5"
      >
        {/* Inquiry summary */}
        {thread.inquiry && (
          <details className="rounded-xl border border-line bg-surface-low p-3" open={thread.proposals.length === 0}>
            <summary className="flex cursor-pointer items-center gap-2 type-label text-ink">
              <Info aria-hidden /> Inquiry details
            </summary>
            <dl className="mt-3 grid gap-2 type-body-sm sm:grid-cols-3">
              <div><dt className="type-caption text-ink-secondary">Event</dt><dd>{thread.inquiry.eventType || "—"}</dd></div>
              <div><dt className="type-caption text-ink-secondary">Date</dt><dd>{formatDate(thread.inquiry.eventDate)}{thread.inquiry.eventTime && `, ${formatTime24(thread.inquiry.eventTime)}`}</dd></div>
              <div><dt className="type-caption text-ink-secondary">Duration</dt><dd>{thread.inquiry.duration || "—"}</dd></div>
              <div><dt className="type-caption text-ink-secondary">Where</dt><dd>{[thread.inquiry.venue, thread.inquiry.city].filter(Boolean).join(", ") || "—"}</dd></div>
              <div><dt className="type-caption text-ink-secondary">Estimated budget</dt><dd>{thread.inquiry.estimatedBudgetInr ? formatPaise(thread.inquiry.estimatedBudgetInr * 100) : "Not shared"}</dd></div>
              <div className="sm:col-span-3"><dt className="type-caption text-ink-secondary">Requirements</dt><dd className="whitespace-pre-line">{thread.inquiry.requirements || "—"}</dd></div>
            </dl>
          </details>
        )}

        {/* Accepted / booking */}
        {booking && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-status-success-border bg-status-success-soft p-4">
            <p className="type-body-sm text-ink">
              Proposal v{booking.acceptedProposalVersion} ({formatPaise(booking.grossAmountPaise)}) was accepted. Negotiation is closed.
            </p>
            <Button asChild size="sm" variant="outline">
              <Link to={`/bookings/${booking.id}`}>Open booking</Link>
            </Button>
          </div>
        )}

        <OfferTimeline proposals={thread.proposals} viewerId={viewerId} artistUserId={thread.artistUserId} actionsFor={(p) => (p.id === pending?.id ? pendingActions : undefined)} />

        {pollFailed && (
          <p role="alert" className="mb-3 rounded-lg bg-status-warning-soft px-3 py-2 type-body-sm text-status-warning">
            New messages aren't loading. Check your connection.{" "}
            <button type="button" className="underline underline-offset-2 touch:inline-flex touch:min-h-11 touch:items-center" onClick={() => void pollMessages().catch(() => {})}>Try again</button>
          </p>
        )}

        {/* Messages */}
        <ol className="space-y-3" aria-label="Messages" aria-live="polite">
          {messages.map((m, index) => {
            const previousMessage = messages[index - 1];
            const dateSeparator = !previousMessage || formatDate(previousMessage.createdAt) !== formatDate(m.createdAt);
            if (m.senderRole === "system") {
              return (
                <li key={m.id}>
                  {dateSeparator && <p className="mb-2 text-center type-metadata text-ink-secondary">{formatDate(m.createdAt)}</p>}
                  <div className="flex justify-center">
                    <p className="max-w-md rounded-full bg-surface-low px-3 py-1 text-center type-caption text-ink-secondary">
                      <HandCoins size={12} className="mr-1 inline" aria-hidden />
                      {m.body}, {formatRelative(m.createdAt)}
                    </p>
                  </div>
                </li>
              );
            }
            const mine = m.senderUserId === viewerId;
            return (
              <li key={m.id}>
                {dateSeparator && <p className="mb-2 text-center type-metadata text-ink-secondary">{formatDate(m.createdAt)}</p>}
                <div className={cn("flex", mine ? "justify-end" : "justify-start")}>
                  <div className={cn("max-w-[85%] rounded-2xl px-3.5 py-2.5 sm:max-w-[70%]", mine ? "rounded-br-md border border-line-subtle bg-brand-subtle text-ink" : "rounded-bl-md border border-line bg-surface text-ink")}>
                    {!mine && <p className="type-label-sm text-ink-secondary">{m.senderName}</p>}
                    <p className="whitespace-pre-wrap break-words type-body">{m.body}</p>
                    {!mine && role === "client" && m.flags?.reason?.includes(DIVERSION_FLAG) && (
                      <p data-testid="diversion-warning" className="mt-2 flex items-start gap-1.5 rounded-lg bg-status-warning-soft p-2 type-caption text-ink">
                        <WarningCircle size={14} className="mt-0.5 shrink-0 text-status-warning" aria-hidden />
                        <span>
                          {DIVERSION_WARNING} <Link to="/safety" className="underline underline-offset-2">Staying safe on Cultgig</Link>
                        </span>
                      </p>
                    )}
                    {m.attachments?.map((attachment) => (
                      <img
                        key={attachment.publicId}
                        src={attachment.url}
                        alt="Image attachment"
                        loading="lazy"
                        width={320}
                        height={240}
                        className="mt-2 h-56 w-72 max-w-full rounded-lg bg-surface-low object-contain"
                      />
                    ))}
                    <div className="mt-1 flex items-center justify-end gap-2 type-metadata text-ink-secondary">
                      <span>{formatRelative(m.createdAt)}</span>
                      {!mine && <ReportDialog targetType="message" targetId={m.id} targetLabel="this message" trigger={<button type="button" className="underline underline-offset-2 touch:-my-3 touch:inline-flex touch:min-h-11 touch:min-w-11 touch:items-center">Report</button>} />}
                      {m.deliveryStatus === "sending" && <span>Sending…</span>}
                      {m.deliveryStatus === "sent" && <span>Sent</span>}
                      {m.deliveryStatus === "failed" && (
                        <>
                          <span className="text-status-error">Failed</span>
                          <button
                            type="button"
                            className="text-brand underline underline-offset-2"
                            onClick={() => void sendText(m.body === "[Image]" ? "" : m.body, m.attachments ?? [], m.id)}
                          >
                            Retry
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <div className="border-t border-line bg-surface p-3">
        {attachments.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-2" aria-label="Attached images">
            {attachments.map((attachment) => (
              <div key={attachment.publicId} className="relative">
                <img src={attachment.url} alt="Image ready to send" width={64} height={64} className="size-16 rounded-lg object-cover" />
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  className="absolute -right-2 -top-2 size-8"
                  aria-label="Remove attached image"
                  onClick={() => setAttachments((current) => current.filter((item) => item.publicId !== attachment.publicId))}
                >
                  <X aria-hidden />
                </Button>
              </div>
            ))}
          </div>
        )}
        <div className="mb-2">
          <MediaUploader
            compact
            purpose="chatImage"
            contextId={thread.id}
            currentCount={attachments.length}
            multiple
            onUploaded={(media) => setAttachments((current) => [
              ...current,
              { publicId: media.publicId, url: media.url, kind: "image" },
            ])}
          />
        </div>
        {!booking && !pending && !roundsExhausted && (
          <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg bg-surface-low p-2.5">
            <p className="flex-1 type-body-sm text-ink-secondary">
              {latest ? "No offer is open. Either of you can send a new one." : role === "artist" ? "Ready to quote? Send a formal offer with your price and terms." : "You can also propose terms yourself."}
            </p>
            <Button size="sm" onClick={() => setComposer({ open: true, basis: latest })}>
              <HandCoins aria-hidden /> {role === "artist" ? "Send offer" : "Propose terms"}
            </Button>
          </div>
        )}
        {!booking && !pending && roundsExhausted && (
          <p className="mb-2 rounded-lg bg-surface-low p-2.5 type-body-sm text-ink-secondary">
            The five-offer limit has been reached. This negotiation can no longer be changed.
          </p>
        )}
        <form onSubmit={send} className="flex items-end gap-2">
          <label htmlFor="msg-body" className="sr-only">
            Message {otherName}
          </label>
          <Textarea
            id="msg-body"
            rows={1}
            maxLength={1_000}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              updateActivity();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send(e as unknown as FormEvent);
              }
            }}
            placeholder={`Message ${otherName}`}
            className="max-h-40 min-h-10 touch:min-h-11 resize-none"
          />
          <Button type="submit" size="icon" disabled={!body.trim() && attachments.length === 0} aria-label="Send message">
            <PaperPlaneRight weight="fill" aria-hidden />
          </Button>
        </form>
        {role === "client" && (
          <div className="mt-2 flex flex-wrap gap-2" aria-label="Quick replies">
            {[
              ["Ask about availability", "Hi! Are you available for this event date?"],
              ["Ask what's included", "Hi! Could you share what's included in your quote?"],
              ["Ask for a revised quote", "Hi! Could you send a revised quote for this event?"],
            ].map(([label, message]) => (
              <Button key={label} type="button" variant="outline" size="sm" onClick={() => setBody(message)}>
                {label}
              </Button>
            ))}
          </div>
        )}
        <p className="mt-2 flex justify-between gap-4 type-metadata text-ink-secondary">
          <span className="hidden sm:inline"><kbd className="rounded border border-line bg-surface-low px-1 font-sans">Enter</kbd> sends · <kbd className="rounded border border-line bg-surface-low px-1 font-sans">Shift</kbd> + <kbd className="rounded border border-line bg-surface-low px-1 font-sans">Enter</kbd> adds a line</span>
          <span aria-live="polite">{body.length}/1,000 characters · Keep payments on Cultgig</span>
        </p>
      </div>

      <ProposalComposer
        open={composer.open}
        onOpenChange={(o) => setComposer((c) => ({ ...c, open: o }))}
        thread={thread}
        basis={composer.basis}
        onSubmit={async (draft) => Boolean(await run((b) => b.market.sendProposal(thread.id, draft).then(() => true), { success: "Offer sent" }))}
      />
    </div>
  );
}

export default function MessagesPage({ conversationId }: { conversationId?: string }) {
  usePageMeta("Messages");
  const { query } = useRouter();
  const { viewer, conversations, refresh } = useMarketplace();
  const conversationList = useConversationList();
  const poll = useCallback(async () => {
    if (!await refresh()) throw new Error("The message refresh failed.");
  }, [refresh]);
  usePollQuery(["conversation-list", viewer?.id ?? null], poll, 30_000, { enabled: Boolean(viewer) });
  const active = useMemo(() => conversations.find((c) => c.id === conversationId), [conversations, conversationId]);
  const openOfferOnMount = query.get("compose") === "offer";
  if (!viewer) return null;

  if (conversationId && !active) {
    return <NotFoundState title="Conversation not found" description="It may belong to a different account, or the link may be wrong." backTo="/messages" backLabel="All messages" />;
  }

  if (!conversations.length && !conversationList.isLoading && !conversationList.isError && !conversationList.data?.length) {
    return (
      <div className="space-y-6">
        <h1 className="type-h1 text-ink-strong">Messages</h1>
        <EmptyState
          icon={ChatCircleText}
          title="No conversations yet"
          description={viewer.activeRole === "client" ? "Contact an artist from their profile, or open a conversation with an applicant on one of your gigs." : "Conversations start when a client contacts you or opens your gig application."}
          action={viewer.activeRole === "client" ? { label: "Find artists", to: "/explore" } : { label: "Discover gigs", to: "/artist/gigs" }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className={cn("type-h1 text-ink-strong", active && "sr-only lg:not-sr-only")}>Messages</h1>
      <div className="grid h-[calc(100dvh-var(--header-height)-var(--bottom-nav-height)-80px)] min-h-96 overflow-hidden rounded-xl border border-line bg-surface lg:h-[calc(100dvh-var(--header-height)-120px)] lg:min-h-[520px] lg:grid-cols-[320px_1fr]">
        <div className={cn("min-h-0 min-w-0 border-r border-line", active && "hidden lg:block")}>
          <ConversationList
            conversations={conversationList.data ?? []}
            threads={conversations}
            activeId={active?.id}
            viewerId={viewer.id}
            isClient={viewer.activeRole === "client"}
            isLoading={conversationList.isLoading}
            isError={conversationList.isError}
            retry={() => void conversationList.refetch()}
          />
        </div>
        <div className={cn("min-h-0 min-w-0", !active && "hidden lg:flex lg:items-center lg:justify-center")}>
          {active ? (
            <ThreadView key={active.id} thread={active} openOfferOnMount={openOfferOnMount} />
          ) : (
            <div className="p-8 text-center">
              <ChatCircleText size={36} className="mx-auto text-ink-muted" aria-hidden />
              <p className="mt-2 type-body text-ink-secondary">Select a conversation to read messages and offers.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

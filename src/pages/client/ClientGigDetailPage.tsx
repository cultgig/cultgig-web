import { useCallback, useEffect, useMemo, useState } from "react";
import { ChatCircleText, Columns, ImageSquare, PencilSimple, Star, UsersThree, XCircle } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { SafeImage } from "@/components/shared/SafeImage";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { ApplicationStatusBadge, GigStatusBadge } from "@/components/shared/StatusBadge";
import { DefinitionList, PageHeader, RatingStars, SectionCard, UserAvatar } from "@/components/shared/primitives";
import { EmptyState, ErrorState, ListSkeleton, NotFoundState, PageSkeleton } from "@/components/shared/states";
import { budgetLabel, deadlineLabel } from "@/components/marketplace/GigCard";
import { categoryLabel } from "@/data/categories";
import { APPLICATION_DECLINE_REASONS, canTransitionGig, GIG_STATUS_LABELS, type ApplicationDeclineReason } from "@/domain/gigs";
import { computeBookingFees } from "@/domain/fees";
import { formatPaise } from "@/domain/money";
import { toUserMessage } from "@/domain/errors";
import { mediaUrl } from "@/domain/mediaUrl";
import { appConfig } from "@/config/env";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link, useRouter } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { ArtistCardDto } from "@/domain/artistSearch";
import type { ClientGigDetail, GigApplicant, GigApplicantPage, GigApplicantSort } from "@/services/backend/types";
import type { ApplicationStatus, GigStatus } from "@/types/marketplace";
import { formatDate, formatTime24 } from "@/utils/format";

type ApplicantFilter = ApplicationStatus | "all";

const applicantTabs: { value: ApplicantFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "submitted", label: "New" },
  { value: "shortlisted", label: "Shortlisted" },
  { value: "in_negotiation", label: "In negotiation" },
  { value: "accepted", label: "Accepted" },
  { value: "declined", label: "Declined" },
];

function publicImage(publicId: string, width: 640): string {
  if (!publicId) return "";
  if (/^https?:\/\//.test(publicId)) return publicId;
  try {
    return mediaUrl(publicId, { kind: "image", w: width }, appConfig.cloudinaryCloudName);
  } catch {
    return "";
  }
}

function applicantFeeLine(quotePaise: number) {
  const fee = computeBookingFees(quotePaise);
  return (
    <span className="font-semibold tabular-nums text-ink">
      {formatPaise(quotePaise)} + {formatPaise(fee.clientFeePaise)} fee = {formatPaise(fee.clientTotalPaise)}
    </span>
  );
}

function ApplicantCard({
  applicant,
  selected,
  onSelect,
  onShortlist,
  onMessage,
  onRequestQuote,
  onDecline,
  selectionDisabled,
}: {
  applicant: GigApplicant;
  selected: boolean;
  onSelect: (checked: boolean) => void;
  onShortlist: () => void;
  onMessage: () => void;
  onRequestQuote: () => void;
  onDecline: () => void;
  selectionDisabled: boolean;
}) {
  const { artist } = applicant;
  const canAct = applicant.status === "submitted" || applicant.status === "shortlisted";
  return (
    <li className="rounded-xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <Checkbox
          checked={selected}
          onCheckedChange={(value) => onSelect(value === true)}
          aria-label={`Compare ${artist.displayName}`}
          className="mt-3"
          disabled={selectionDisabled && !selected}
        />
        <UserAvatar name={artist.displayName} src={publicImage(artist.avatarPublicId, 640)} className="size-11" />
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Link to={`/artists/${artist.slug}`} className="type-h4 text-ink hover:text-brand touch:inline-flex touch:min-h-11 touch:items-center">{artist.displayName}</Link>
                <ApplicationStatusBadge status={applicant.status} />
              </div>
              <p className="type-caption text-ink-secondary">{categoryLabel(artist.primaryCategory)} · {artist.city} · {artist.responseLabel}</p>
            </div>
            {artist.ratingCount > 0 && <RatingStars value={artist.ratingAvg} count={artist.ratingCount} />}
          </div>
          <p className="type-body-sm text-ink">{applicantFeeLine(applicant.quotePaise)}</p>
          {applicant.matchReasons.length > 0 && (
            <ul className="flex flex-wrap gap-1.5" aria-label="Why this artist matches">
              {applicant.matchReasons.map((reason) => (
                <li key={reason} className="rounded-full bg-brand-subtle px-2.5 py-1 type-caption text-brand">{reason}</li>
              ))}
            </ul>
          )}
          <blockquote className="whitespace-pre-line rounded-lg bg-surface-low p-3 type-body-sm text-ink-secondary">
            {applicant.coverNote}
          </blockquote>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={onMessage}><ChatCircleText aria-hidden /> Message</Button>
            {canAct && (
              <>
                <Button size="sm" variant="outline" onClick={onRequestQuote}>Request a revised quote</Button>
                {applicant.status === "submitted" && (
                  <Button size="sm" variant="outline" onClick={onShortlist}><Star aria-hidden /> Shortlist</Button>
                )}
                <Button size="sm" variant="ghost" onClick={onDecline}><XCircle aria-hidden /> Decline</Button>
              </>
            )}
          </div>
        </div>
      </div>
    </li>
  );
}

function ApplicantCompareSheet({
  open,
  onOpenChange,
  applicants,
  onMessage,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  applicants: GigApplicant[];
  onMessage: (applicant: GigApplicant) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>Compare applicants</SheetTitle>
          <SheetDescription>Compare up to three quotes, ratings, response times and portfolio previews.</SheetDescription>
        </SheetHeader>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {applicants.map((applicant) => {
            const artist = applicant.artist;
            return (
              <article key={applicant.applicationId} className="space-y-3 rounded-xl border border-line p-3">
                {applicant.portfolioPreview ? (
                  <SafeImage src={publicImage(applicant.portfolioPreview.publicId, 640)} alt={`${artist.displayName}: ${applicant.portfolioPreview.title}`} className="aspect-[4/3] w-full rounded-lg object-cover" />
                ) : (
                  <div className="flex aspect-[4/3] items-center justify-center rounded-lg bg-surface-low text-ink-muted"><ImageSquare size={28} aria-hidden /></div>
                )}
                <h3 className="type-h4 text-ink">{artist.displayName}</h3>
                <p className="type-body-sm text-ink">{applicantFeeLine(applicant.quotePaise)}</p>
                <p className="type-caption text-ink-secondary">
                  {artist.ratingCount ? `${artist.ratingAvg.toFixed(1)} / 5 (${artist.ratingCount} reviews)` : "No reviews yet"}
                </p>
                <p className="type-caption text-ink-secondary">Response: {artist.responseLabel}</p>
                <Button size="sm" variant="outline" className="w-full" onClick={() => onMessage(applicant)}>Message</Button>
              </article>
            );
          })}
        </div>
      </SheetContent>
    </Sheet>
  );
}

export default function ClientGigDetailPage({ gigId }: { gigId: string }) {
  const { backend, run } = useMarketplace();
  const { navigate } = useRouter();
  const [detail, setDetail] = useState<ClientGigDetail | null>(null);
  const [applicantPage, setApplicantPage] = useState<GigApplicantPage>({ items: [], nextCursor: null });
  const [filter, setFilter] = useState<ApplicantFilter>("all");
  const [sort, setSort] = useState<GigApplicantSort>("best_match");
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [comparing, setComparing] = useState(false);
  const [declining, setDeclining] = useState<GigApplicant | null>(null);
  const [declineReason, setDeclineReason] = useState<ApplicationDeclineReason | "">("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [invites, setInvites] = useState<ArtistCardDto[]>([]);
  const [loadingInvites, setLoadingInvites] = useState(false);
  const [inviting, setInviting] = useState(false);

  const load = useCallback(async (append = false, cursor?: string) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const [gigResult, applicantsResult] = await Promise.all([
        backend.market.getMyGig(gigId),
        backend.market.listGigApplicants({
          gigId,
          ...(filter === "all" ? {} : { status: filter }),
          sort,
          ...(cursor ? { cursor } : {}),
        }),
      ]);
      setDetail(gigResult);
      setApplicantPage((current) => ({
        ...applicantsResult,
        items: append ? [...current.items, ...applicantsResult.items] : applicantsResult.items,
      }));
    } catch (caught) {
      setError(toUserMessage(caught, "We couldn't load this gig and its applicants."));
      if (caught instanceof Error && "code" in caught && caught.code === "not_found") setNotFound(true);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [backend, filter, gigId, sort]);

  useEffect(() => {
    setCompareIds([]);
    void load();
  }, [load]);

  const gig = detail?.gig;
  usePageMeta(gig ? gig.title : "Gig applicants");
  const deadline = gig ? deadlineLabel(gig.applicationDeadline) : null;
  const applicants = applicantPage.items;
  const compareApplicants = useMemo(
    () => applicants.filter((applicant) => compareIds.includes(applicant.applicationId)),
    [applicants, compareIds],
  );

  const openConversation = async (applicant: GigApplicant, requestQuote = false) => {
    const conversationId = await run((b) => b.market.openApplicationConversation(applicant.applicationId));
    if (conversationId) navigate(`/messages/${conversationId}${requestQuote ? "?compose=offer" : ""}`);
  };

  const changeApplication = async (
    applicant: GigApplicant,
    status: "shortlisted" | "declined",
    reason?: ApplicationDeclineReason,
  ) => {
    await run((b) => b.market.setApplicationStatus(applicant.applicationId, status, reason), {
      success: status === "shortlisted" ? "Artist shortlisted" : "Applicant declined",
    });
    setDeclining(null);
    setDeclineReason("");
    await load();
  };

  const inviteArtists = async () => {
    if (!gig) return;
    setInviting(true);
    await run(async (b) => {
      const result = await b.market.searchArtists({ category: gig.category, city: gig.city, sort: "best", limit: 5 });
      setInvites(result.items);
      for (const artist of result.items) {
        await b.market.createInquiry({
          artistProfileId: artist.id,
          inquiry: {
            eventTitle: gig.title,
            eventType: categoryLabel(gig.category),
            eventDate: gig.eventDate,
            eventTime: gig.startTime,
            city: gig.city,
            venue: gig.venueArea,
            duration: gig.durationSummary,
            requirements: gig.description,
            estimatedBudgetInr: gig.budgetMaxInr,
          },
          message: `We'd love to invite you to apply for "${gig.title}". Please let us know if this event could be a fit.`,
        });
      }
      return result.items.length;
    }, { success: "Invitations sent to matching artists" });
    setInviting(false);
  };

  const loadInviteSuggestions = useCallback(async () => {
    if (!gig || gig.status === "draft") return;
    setLoadingInvites(true);
    try {
      const result = await backend.market.searchArtists({ category: gig.category, city: gig.city, sort: "best", limit: 5 });
      setInvites(result.items);
    } catch (caught) {
      setError(toUserMessage(caught, "We couldn't load matching artists."));
    } finally {
      setLoadingInvites(false);
    }
  }, [backend, gig]);

  useEffect(() => {
    if (gig && applicants.length === 0 && filter === "all") void loadInviteSuggestions();
  }, [applicants.length, filter, gig, loadInviteSuggestions]);

  const bulkDecline = async () => {
    if (!gig) return;
    await run(async (b) => {
      let cursor: string | undefined;
      do {
        const page = await b.market.listGigApplicants({ gigId, status: "submitted", sort: "newest", ...(cursor ? { cursor } : {}) });
        for (const applicant of page.items) {
          await b.market.setApplicationStatus(applicant.applicationId, "declined", "chose_someone_else");
        }
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
    }, { success: "Remaining applicants notified" });
    await load();
  };

  if (loading && !detail) return <PageSkeleton rows={2} />;
  if (notFound) return <NotFoundState title="Gig not found" description="It may have been deleted, or it belongs to another account." backTo="/client/gigs" backLabel="My gigs" />;
  if (error && !detail) return <div className="page-container py-10"><ErrorState description={error} onRetry={() => void load()} /></div>;
  if (!gig) return null;

  return (
    <div className="space-y-6">
      {error && <ErrorState description={error} onRetry={() => void load()} />}
      <PageHeader
        back={{ to: "/client/gigs", label: "My gigs" }}
        title={gig.title || "Untitled draft"}
        description={<span className="flex flex-wrap items-center gap-2"><GigStatusBadge status={gig.status} /> {categoryLabel(gig.category)} · {formatDate(gig.eventDate)} · {gig.venueType === "online" ? "Online" : gig.city}</span>}
        actions={
          <>
            <Button asChild variant="outline"><Link to={`/client/gigs/${gig.id}/edit`}><PencilSimple aria-hidden /> Edit</Link></Button>
            {canTransitionGig(gig.status, "paused") && (
              <ConfirmDialog
                trigger={<Button variant="outline">Pause</Button>}
                title="Pause this gig?"
                description="It will be hidden from search and stop accepting new applications."
                confirmLabel="Pause gig"
                onConfirm={async () => {
                  await run((b) => b.market.setGigStatus(gig.id, "paused"), { success: "Gig paused" });
                  await load();
                }}
              />
            )}
            {canTransitionGig(gig.status, "closed") && (
              <ConfirmDialog
                trigger={<Button variant="outline">Close</Button>}
                title="Close this gig?"
                description="It will stop accepting applications and cannot be reopened."
                confirmLabel="Close gig"
                destructive
                onConfirm={async () => {
                  await run((b) => b.market.setGigStatus(gig.id, "closed"), { success: "Gig closed" });
                  await load();
                }}
              />
            )}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <section className="min-w-0 space-y-4" aria-label="Applicants">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="type-h2 text-ink">Applicants ({detail.applicantSummary.total})</h2>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={sort} onValueChange={(value) => setSort(value as GigApplicantSort)}>
                <SelectTrigger aria-label="Sort applicants" className="w-48"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="best_match">Best match</SelectItem>
                  <SelectItem value="lowest_quote">Lowest quote</SelectItem>
                  <SelectItem value="highest_rating">Highest rating</SelectItem>
                  <SelectItem value="newest">Newest</SelectItem>
                </SelectContent>
              </Select>
              <Button variant="outline" size="sm" disabled={compareIds.length < 2} onClick={() => setComparing(true)}>
                <Columns aria-hidden /> Compare {compareIds.length ? `(${compareIds.length}/3)` : ""}
              </Button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <div className="flex min-w-max gap-1 border-b border-line" role="tablist" aria-label="Filter applicants">
              {applicantTabs.map((tab) => (
                <button
                  type="button"
                  key={tab.value}
                  role="tab"
                  aria-selected={filter === tab.value}
                  className={`border-b-2 px-3 py-2 touch:min-h-11 touch:min-w-11 type-label ${filter === tab.value ? "border-brand text-brand" : "border-transparent text-ink-secondary hover:text-ink"}`}
                  onClick={() => setFilter(tab.value)}
                >
                  {tab.label}{tab.value !== "all" && <span className="ml-1">{detail.applicantSummary.byStatus[tab.value] ?? 0}</span>}
                </button>
              ))}
            </div>
          </div>
          {applicants.length ? (
            <>
              <ul className="space-y-3">
                {applicants.map((applicant) => (
                  <ApplicantCard
                    key={applicant.applicationId}
                    applicant={applicant}
                    selected={compareIds.includes(applicant.applicationId)}
                    selectionDisabled={compareIds.length >= 3}
                    onSelect={(checked) => setCompareIds((ids) => checked
                      ? [...ids, applicant.applicationId].slice(-3)
                      : ids.filter((id) => id !== applicant.applicationId))}
                    onShortlist={() => void changeApplication(applicant, "shortlisted")}
                    onMessage={() => void openConversation(applicant)}
                    onRequestQuote={() => void openConversation(applicant, true)}
                    onDecline={() => { setDeclining(applicant); setDeclineReason(""); }}
                  />
                ))}
              </ul>
              {applicantPage.nextCursor && (
                <div className="flex justify-center">
                  <Button variant="outline" disabled={loadingMore} onClick={() => void load(true, applicantPage.nextCursor!)}>
                    {loadingMore ? "Loading…" : "Load more applicants"}
                  </Button>
                </div>
              )}
            </>
          ) : detail.applicantSummary.total > 0 ? (
            <EmptyState compact icon={UsersThree} title="No applicants in this view" description="Try another applicant filter." action={{ label: "Show all", onClick: () => setFilter("all") }} />
          ) : gig.status === "draft" ? (
            <EmptyState compact icon={UsersThree} title="This gig is a draft" description="Publish it before inviting artists or receiving applications." />
          ) : (
            <div className="space-y-4">
              <EmptyState
                compact
                icon={UsersThree}
                title="No applicants yet"
                description="Artists usually reply within a day — here are 5 matching artists you can invite."
                action={{ label: loadingInvites ? "Finding artists…" : inviting ? "Sending invitations…" : "Invite matching artists", onClick: () => void inviteArtists() }}
              />
              {invites.length > 0 && (
                <ul className="space-y-2">
                  {invites.map((artist) => (
                    <li key={artist.id} className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3">
                      <UserAvatar name={artist.displayName} src={publicImage(artist.avatarPublicId, 640)} className="size-10" />
                      <div className="min-w-0 flex-1">
                        <Link to={`/artists/${artist.slug}`} className="type-label text-ink hover:text-brand">{artist.displayName}</Link>
                        <p className="type-caption text-ink-secondary">{categoryLabel(artist.primaryCategory)} · {artist.city}</p>
                      </div>
                      {artist.ratingCount > 0 && <span className="type-caption text-ink-secondary">★ {artist.ratingAvg.toFixed(1)}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {gig.status === "filled" && detail.applicantSummary.byStatus.submitted > 0 && (
            <ConfirmDialog
              trigger={<Button variant="outline">Decline remaining new applicants</Button>}
              title="Notify remaining applicants?"
              description={`This will politely decline ${detail.applicantSummary.byStatus.submitted} new application${detail.applicantSummary.byStatus.submitted === 1 ? "" : "s"} with one confirmation.`}
              confirmLabel="Decline remaining"
              destructive
              onConfirm={bulkDecline}
            />
          )}
        </section>

        <aside className="space-y-4">
          <SectionCard title="Gig summary">
            <DefinitionList
              className="sm:grid-cols-1"
              items={[
                { label: "Budget", value: budgetLabel(gig) },
                { label: "Time", value: `${formatTime24(gig.startTime)}–${formatTime24(gig.endTime)}` },
                { label: "Artists needed", value: String(gig.artistsNeeded) },
                { label: "Applications close", value: deadline ? `${formatDate(gig.applicationDeadline)} (${deadline.text.toLowerCase()})` : "Not published" },
                { label: "Travel", value: gig.travelCovered ? "Covered" : "Not covered" },
              ]}
            />
          </SectionCard>
          <SectionCard title="Description">
            <p className="line-clamp-[10] whitespace-pre-line type-body-sm text-ink-secondary">{gig.description || "No description yet."}</p>
          </SectionCard>
        </aside>
      </div>

      <ApplicantCompareSheet
        open={comparing}
        onOpenChange={setComparing}
        applicants={compareApplicants}
        onMessage={(applicant) => { setComparing(false); void openConversation(applicant); }}
      />

      <Dialog open={declining !== null} onOpenChange={(open) => { if (!open) { setDeclining(null); setDeclineReason(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Decline {declining?.artist.displayName ?? "this applicant"}?</DialogTitle>
            <DialogDescription>Choose a brief reason. The artist will receive a polite update.</DialogDescription>
          </DialogHeader>
          <Select value={declineReason} onValueChange={(value) => setDeclineReason(value as ApplicationDeclineReason)}>
            <SelectTrigger aria-label="Decline reason"><SelectValue placeholder="Choose a reason" /></SelectTrigger>
            <SelectContent>
              {Object.entries(APPLICATION_DECLINE_REASONS).map(([value, label]) => (
                <SelectItem key={value} value={value}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeclining(null)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={!declineReason}
              onClick={() => declining && void changeApplication(declining, "declined", declineReason as ApplicationDeclineReason)}
            >
              Decline applicant
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

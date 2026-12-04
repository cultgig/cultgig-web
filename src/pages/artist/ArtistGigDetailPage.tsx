import { useEffect, useState } from "react";
import { CalendarBlank, CheckCircle, Clock, MapPin, UsersThree } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { ApplySheet } from "@/components/artist/ApplySheet";
import { budgetLabel, deadlineLabel } from "@/components/marketplace/GigCard";
import { ReportDialog } from "@/components/shared/ReportDialog";
import { ApplicationStatusBadge, DemoBadge, GigStatusBadge } from "@/components/shared/StatusBadge";
import { DefinitionList, PageHeader, SectionCard } from "@/components/shared/primitives";
import { PageSkeleton, NotFoundState } from "@/components/shared/states";
import { categoryLabel } from "@/data/categories";
import { isDomainError } from "@/domain/errors";
import { formatPaise } from "@/domain/money";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate, formatTime24, todayDateOnly } from "@/utils/format";
import type { ArtistGig } from "@/services/backend/types";

export default function ArtistGigDetailPage({ gigId }: { gigId: string }) {
  const { applications, viewer, myArtistProfile, backend, run, pendingWrites } = useMarketplace();
  const [gig, setGig] = useState<ArtistGig | null>(null);
  const [loadingGig, setLoadingGig] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [missingGig, setMissingGig] = useState(false);
  const [reloadId, setReloadId] = useState(0);
  usePageMeta(gig ? gig.title : "Gig not found");
  const [open, setOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const today = todayDateOnly();

  useEffect(() => {
    let active = true;
    setLoadingGig(true);
    setLoadError(false);
    setMissingGig(false);
    setGig(null);
    void backend.market.getGig(gigId)
      .then((result) => { if (active) setGig(result); })
      .catch((error: unknown) => {
        if (!active) return;
        if (isDomainError(error) && error.code === "not_found") setMissingGig(true);
        else setLoadError(true);
      })
      .finally(() => { if (active) setLoadingGig(false); });
    return () => { active = false; };
  }, [backend, gigId, reloadId]);

  if (loadingGig) return <PageSkeleton rows={5} />;
  if (missingGig) return <NotFoundState title="This gig isn't available" description="It may have closed, been filled or removed by the client." backTo="/artist/gigs" backLabel="Discover gigs" />;
  if (loadError && !gig) return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-6">
      <p role="alert" className="type-body text-ink">We couldn't load this gig. It may have closed, or your connection may have dropped.</p>
      <div className="flex gap-2">
        <Button onClick={() => setReloadId((value) => value + 1)}>Try again</Button>
        <Button variant="outline" asChild><Link to="/artist/gigs">Discover gigs</Link></Button>
      </div>
    </div>
  );
  if (!gig) return <NotFoundState title="This gig isn't available" description="It may have been closed, filled or removed by the client." backTo="/artist/gigs" backLabel="Discover gigs" />;
  const existing = applications.find((a) => a.gigId === gig.id && a.artistUserId === viewer?.id);
  const deadline = deadlineLabel(gig.applicationDeadline);
  const closed = gig.status !== "open" || gig.applicationDeadline < today;
  const unavailable = !gig.dateBookable;
  const applyBlockedReason = !myArtistProfile?.published
    ? "Your artist profile must be published before you can apply."
    : unavailable
      ? gig.dateConflictReason ?? "This event date is unavailable on your calendar."
      : null;

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ to: "/artist/gigs", label: "Discover gigs" }}
        title={gig.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <GigStatusBadge status={gig.status} /> <span>{categoryLabel(gig.category)}, {gig.eventType}</span> {gig.isSample && <DemoBadge />}
          </span>
        }
        actions={<ReportDialog targetType="gig" targetId={gig.id} targetLabel="this gig" trigger={<Button variant="ghost" size="sm">Report</Button>} />}
      />

      {submitted && (
        <div role="status" className="flex flex-col gap-3 rounded-xl border border-status-success-border bg-status-success-soft p-5 sm:flex-row sm:items-center">
          <CheckCircle size={32} weight="fill" className="shrink-0 text-status-success" aria-hidden />
          <div className="flex-1">
            <p className="type-h4 text-ink">Application sent to {gig.clientDisplayName}</p>
            <p className="type-body-sm text-ink-secondary">Your quote is your first offer and the chat is open. You'll be notified when they respond.</p>
          </div>
          <div className="flex gap-2">
            <Button asChild size="sm"><Link to="/artist/applications">Track applications</Link></Button>
            <Button asChild size="sm" variant="outline"><Link to="/artist/gigs">More gigs</Link></Button>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <SectionCard title="About the gig">
            <p className="whitespace-pre-line type-body text-ink-secondary">{gig.description}</p>
          </SectionCard>
          <SectionCard title="Details">
            <DefinitionList
              items={[
                { label: "Date", value: <span className="inline-flex items-center gap-1"><CalendarBlank size={14} aria-hidden /> {formatDate(gig.eventDate)}</span> },
                { label: "Time", value: <span className="inline-flex items-center gap-1"><Clock size={14} aria-hidden /> {formatTime24(gig.startTime)}–{formatTime24(gig.endTime)}</span> },
                { label: "Location", value: <span className="inline-flex items-center gap-1"><MapPin size={14} aria-hidden /> {gig.workingMode === "remote" ? "Remote" : `${gig.venueArea ? `${gig.venueArea}, ` : ""}${gig.city}`}</span> },
                { label: "Duration", value: gig.durationSummary },
                { label: "Artists needed", value: <span className="inline-flex items-center gap-1"><UsersThree size={14} aria-hidden /> {gig.artistsNeeded}</span> },
                { label: "Travel", value: gig.travelCovered ? "Covered by client" : "Not covered, include it in your quote" },
                { label: "Requirements", value: gig.requirements },
                { label: "Deliverables", value: gig.deliverables },
                { label: "Equipment & space", value: gig.equipmentAndSpaceNotes },
                { label: "Experience preferred", value: gig.experiencePreference },
                { label: "Special instructions", value: gig.specialInstructions },
                { label: "References", value: gig.references },
              ].filter((i) => i.value)}
            />
          </SectionCard>
        </div>
        <aside className="space-y-4 lg:sticky lg:top-4 lg:self-start">
          <SectionCard>
            <p className="type-caption text-ink-secondary">Budget</p>
            <p className="type-h2 text-ink-strong">{budgetLabel(gig)}</p>
            <p className={`mt-1 type-body-sm ${deadline.urgent ? "font-semibold text-status-warning" : "text-ink-secondary"}`}>{deadline.text}, {formatDate(gig.applicationDeadline)}</p>
            <div className="mt-4">
              {existing ? (
                <div className="space-y-2">
                  <p className="flex items-center gap-2 type-body-sm text-ink">You applied <ApplicationStatusBadge status={existing.status} /></p>
                  <p className="type-caption text-ink-secondary">Quote: {formatPaise(existing.quotedAmountPaise)}</p>
                  <Button asChild variant="outline" className="w-full"><Link to={existing.conversationId ? `/messages/${existing.conversationId}` : "/artist/applications"}>{existing.conversationId ? "Open conversation" : "View application"}</Link></Button>
                </div>
              ) : closed ? (
                <p className="type-body-sm text-ink-secondary">This gig is no longer accepting applications.</p>
              ) : (
                <div className="space-y-2">
                  <Button className="w-full" size="lg" disabled={Boolean(applyBlockedReason) || pendingWrites > 0} onClick={() => setOpen(true)}>Apply to this gig</Button>
                  {applyBlockedReason && <p className="type-caption text-ink-secondary">{applyBlockedReason}</p>}
                </div>
              )}
            </div>
          </SectionCard>
          <SectionCard title="Posted by">
            <p className="type-label text-ink">{gig.clientDisplayName}</p>
            <p className="type-caption text-ink-secondary">{gig.clientGigCount} {gig.clientGigCount === 1 ? "gig" : "gigs"} posted · posted {formatDate(gig.createdAt)}</p>
            <p className="mt-2 type-caption text-ink-secondary">Contact details are shared in Messages once the client opens a conversation.</p>
          </SectionCard>
        </aside>
      </div>

      <ApplySheet
        gig={gig}
        services={myArtistProfile?.packages ?? []}
        open={open}
        onOpenChange={setOpen}
        onApplied={() => setSubmitted(true)}
      />
    </div>
  );
}

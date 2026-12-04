import { Copy, Eye, PencilSimple, Pause, Play } from "@phosphor-icons/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { ErrorState, PageSkeleton } from "@/components/shared/states";
import { PageHeader, SectionCard } from "@/components/shared/primitives";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import { profileCompletion } from "@/state/selectors";

export default function ArtistProfilePage() {
  usePageMeta("My artist profile");
  const { myArtistProfile, loading, loadError, refresh, run } = useMarketplace();

  if (loading) return <PageSkeleton rows={2} />;
  if (loadError) {
    return (
      <div className="space-y-4">
        <ErrorState description={loadError} onRetry={() => void refresh()} />
      </div>
    );
  }
  if (!myArtistProfile) {
    return (
      <SectionCard title="Create your artist profile">
        <p className="type-body-sm text-ink-secondary">Start your artist profile to appear in search and receive inquiries.</p>
        <Button asChild className="mt-4"><Link to="/onboarding/artist">Start profile setup</Link></Button>
      </SectionCard>
    );
  }

  const completion = profileCompletion(myArtistProfile);
  const publicUrl = `${window.location.origin}/artists/${myArtistProfile.slug}`;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(publicUrl);
      toast.success("Profile link copied");
    } catch {
      toast.error("Couldn't copy the profile link. Copy it from your browser address bar instead.");
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="My artist profile"
        description="Review your profile strength and control whether clients can find you."
        actions={
          <>
            <Button asChild variant="outline"><Link to={`/artists/${myArtistProfile.slug}`} target="_blank"><Eye aria-hidden /> Preview as client</Link></Button>
            <Button asChild><Link to="/artist/profile/edit"><PencilSimple aria-hidden /> Edit profile</Link></Button>
          </>
        }
      />

      <SectionCard
        title="Profile strength"
        actions={<span className="type-label tabular-nums text-ink">{completion.percent}%</span>}
      >
        <Progress value={completion.percent} className="h-2" aria-label={`Profile ${completion.percent}% complete`} />
        {completion.missing.length ? (
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">
            {completion.missing.map((missing) => (
              <li key={`${missing.item}-${missing.screen}`}>
                <Link
                  to={missing.screen}
                  className="flex min-h-11 items-center rounded-lg border border-line px-3 py-2 type-body-sm text-ink-secondary hover:border-brand hover:text-brand"
                >
                  {missing.item}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 type-body-sm text-status-success">Your profile meets the publishing requirements.</p>
        )}
      </SectionCard>

      <SectionCard title="Public profile" actions={
        <span className={`rounded-full px-3 py-1 type-label-sm ${myArtistProfile.published ? "bg-status-success-soft text-status-success" : "bg-surface-low text-ink-secondary"}`}>
          {myArtistProfile.published ? "Published" : "Paused or unpublished"}
        </span>
      }>
        <p className="type-body-sm text-ink-secondary">
          {myArtistProfile.published
            ? "Clients can view your profile and contact you."
            : "Your profile is hidden from clients until you publish it."}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {myArtistProfile.published ? (
            <Button
              variant="outline"
              onClick={() => void run((backend) => backend.market.unpublishProfile(), { success: "Your profile is paused" })}
            >
              <Pause aria-hidden /> Pause profile
            </Button>
          ) : (
            <Button
              disabled={!completion.percent || completion.percent < 100}
              onClick={() => void run((backend) => backend.market.publishProfile(), { success: "Your profile is published" })}
            >
              <Play aria-hidden /> Publish profile
            </Button>
          )}
          <Button variant="outline" onClick={() => void copyLink()}><Copy aria-hidden /> Copy profile link</Button>
        </div>
        <p className="mt-3 break-all type-caption text-ink-secondary">{publicUrl}</p>
      </SectionCard>
    </div>
  );
}

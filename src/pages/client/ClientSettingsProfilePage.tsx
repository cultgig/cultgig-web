import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, PageHeader, SectionCard } from "@/components/shared/primitives";
import { ErrorState, ListSkeleton } from "@/components/shared/states";
import { DiscoveryDefaultsCard } from "@/features/account/DiscoveryDefaultsCard";
import { CLIENT_QUESTIONS, clientOptionLabel } from "@/domain/clientOnboardingQuestions";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { useClientOnboarding } from "@/services/queries";
import { useMarketplace } from "@/state/MarketplaceContext";

/** The client's own profile: who they hire for, and where Explore opens. Artists never see it. */
export default function ClientSettingsProfilePage() {
  usePageMeta("Client profile");
  const { viewer, run } = useMarketplace();
  const progress = useClientOnboarding();
  const [name, setName] = useState(viewer?.displayName ?? "");
  const [error, setError] = useState("");
  if (!viewer) return null;

  const saveName = async () => {
    if (!name.trim()) return setError("Your name can't be empty.");
    setError("");
    await run((b) => b.market.updateAccount({ displayName: name, city: viewer.city }), { success: "Name saved" });
  };

  if (progress.isPending) return <ListSkeleton count={3} />;
  if (progress.isError) return <ErrorState description="We couldn't load your profile." onRetry={() => void progress.refetch()} />;
  const answers = progress.data.answers;

  return (
    <div className="space-y-6">
      <PageHeader title="Client profile" description="Details that help us show you the right artists. Artists don't see your budget or answers." />
      <SectionCard title="About you">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="cp-name" label="Name" error={error}>
            <Input id="cp-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />
          </Field>
          <Field id="cp-email" label="Email" hint="Change it under Account, Manage sign-in.">
            <Input id="cp-email" value={viewer.email} disabled />
          </Field>
        </div>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="type-label text-ink-secondary">Hiring for</dt>
            <dd className="type-body text-ink">{answers.clientType ? clientOptionLabel("c1", answers.clientType) : "Not set"}</dd>
          </div>
          {answers.organisationName && (
            <div>
              <dt className="type-label text-ink-secondary">Organisation</dt>
              <dd className="type-body text-ink">{answers.organisationName}</dd>
            </div>
          )}
          <div>
            <dt className="type-label text-ink-secondary">City</dt>
            <dd className="type-body text-ink">{answers.city ? `${answers.city}${answers.state ? `, ${answers.state}` : ""}` : "Not set"}</dd>
          </div>
          {answers.budgetBand && (
            <div>
              <dt className="type-label text-ink-secondary">{CLIENT_QUESTIONS.c4.prompt}</dt>
              <dd className="type-body text-ink">{clientOptionLabel("c4", answers.budgetBand)}</dd>
            </div>
          )}
        </dl>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => void saveName()}>Save name</Button>
          <Button asChild variant="outline">
            <Link to="/onboarding/client?edit=1">Review my setup answers</Link>
          </Button>
        </div>
      </SectionCard>
      <DiscoveryDefaultsCard />
    </div>
  );
}

import { Button } from "@/components/ui/button";
import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { PageHeader, SectionCard } from "@/components/shared/primitives";
import { ErrorState, ListSkeleton } from "@/components/shared/states";
import type { LinkedAccountStatus } from "@/domain/payouts";
import { PayoutMethodForm, usePayoutSettings } from "@/features/payouts/PayoutMethodForm";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";

const STATUS_COPY: Record<LinkedAccountStatus, { title: string; body: string }> = {
  created: { title: "Request received", body: "We'll add you on Razorpay. Watch your email for their messages. This can take a few working days." },
  needs_clarification: { title: "Razorpay needs more from you", body: "Check your email from Razorpay, or contact Cultgig support." },
  activated: { title: "Set-up complete", body: "Earnings from completed bookings go to the bank account Razorpay has verified." },
  rejected: { title: "Set-up wasn't approved", body: "Contact Cultgig support, or ask again once your details are sorted." },
};

export default function ArtistPayoutSetupPage() {
  usePageMeta("Payout set-up");
  const { run } = useMarketplace();
  const { settings, setSettings, error, load } = usePayoutSettings();

  const start = async () => {
    const next = await run((b) => b.market.startPayoutSetup(), { success: "Request sent" });
    if (next) setSettings(next);
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Payout set-up" description="Tell us once, and get paid after each completed booking." />
      {error ? <ErrorState description={error} onRetry={load} /> : !settings ? <ListSkeleton count={2} /> : settings.mode === "manual" ? (
        <PayoutMethodForm />
      ) : (
        <SectionCard title="Bank payouts through Razorpay" description="Razorpay checks your identity and bank account. Cultgig never asks for or stores your PAN or bank number here.">
          <div className="space-y-4">
            {settings.setupStatus && (
              <NoticeBanner tone={settings.setupStatus === "activated" ? "info" : "warning"} title={STATUS_COPY[settings.setupStatus].title}>
                {STATUS_COPY[settings.setupStatus].body}
              </NoticeBanner>
            )}
            {(!settings.setupStatus || settings.setupStatus === "rejected") && (
              <>
                <p className="type-body-sm text-ink-secondary">
                  When you ask, a Cultgig admin shares your name and email with Razorpay to open your payout account.
                </p>
                <Button onClick={() => void start()}>Start payout set-up</Button>
              </>
            )}
          </div>
        </SectionCard>
      )}
      <Button asChild variant="ghost">
        <Link to="/artist/earnings">Back to earnings</Link>
      </Button>
    </div>
  );
}

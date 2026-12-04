import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { PageHeader, SectionCard } from "@/components/shared/primitives";
import { usePageMeta } from "@/hooks/usePageMeta";
import { useMarketplace } from "@/state/MarketplaceContext";

interface EmailQuota {
  day: string;
  count: number;
  limit: number;
}

export default function AdminEmailQuotaPage() {
  usePageMeta("Email quota");
  const { backend } = useMarketplace();
  const [quota, setQuota] = useState<EmailQuota | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const loadQuota = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setQuota(await backend.market.getEmailQuota());
    } catch {
      setError("This page is available to Cultgig administrators only.");
    } finally {
      setLoading(false);
    }
  }, [backend]);

  useEffect(() => {
    void loadQuota();
  }, [loadQuota]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Daily email quota"
        description="Resend usage is reserved below its daily cap so critical notifications can still be delivered."
        actions={<Button variant="outline" onClick={() => void loadQuota()} disabled={loading}>Refresh</Button>}
      />
      <SectionCard title={quota ? quota.day : "Email quota"}>
        {loading ? (
          <p className="type-body-sm text-ink-secondary" role="status">Loading quota...</p>
        ) : error ? (
          <p className="type-body-sm text-status-error" role="alert">{error}</p>
        ) : quota ? (
          <div className="flex items-baseline gap-2">
            <span className="font-display text-4xl font-semibold text-ink">{quota.count}</span>
            <span className="type-body text-ink-secondary">of {quota.limit} reserved emails today (IST)</span>
          </div>
        ) : null}
      </SectionCard>
    </div>
  );
}

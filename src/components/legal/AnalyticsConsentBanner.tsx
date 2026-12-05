import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/lib/router";
import { getAnalyticsConsent, saveAnalyticsConsent, type AnalyticsConsent } from "@/lib/posthog";

export function AnalyticsConsentBanner() {
  const [consent, setConsent] = useState<AnalyticsConsent>(() => getAnalyticsConsent());

  if (consent !== null) return null;

  const choose = (choice: "accepted" | "rejected") => {
    saveAnalyticsConsent(choice);
    setConsent(choice);
  };

  return (
    <aside
      role="region"
      aria-label="Analytics preferences"
      className="border-b border-line bg-surface-low py-3"
    >
      <div className="page-container flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-2xl type-body-sm text-ink-secondary">
          Optional analytics help us improve Cultgig. They are off unless you opt in.{" "}
          <Link to="/privacy" className="text-brand underline touch:inline-flex touch:min-h-11 touch:items-center">Privacy Policy</Link>
        </p>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => choose("rejected")}>Only essential</Button>
          <Button size="sm" onClick={() => choose("accepted")}>Accept analytics</Button>
        </div>
      </div>
    </aside>
  );
}

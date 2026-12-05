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
      className="fixed inset-x-3 bottom-3 z-toast mx-auto max-w-3xl rounded-xl border border-line bg-surface p-4 shadow-lg sm:inset-x-6 sm:bottom-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-2xl type-body-sm text-ink-secondary">
          Optional analytics help us improve Cultgig. They are off unless you opt in.{" "}
          <Link to="/privacy" className="text-brand underline">Privacy Policy</Link>
        </p>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => choose("rejected")}>Only essential</Button>
          <Button size="sm" onClick={() => choose("accepted")}>Accept analytics</Button>
        </div>
      </div>
    </aside>
  );
}

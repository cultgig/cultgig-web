import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { needsArtistLegalReaccept, needsClientLegalReaccept } from "@/domain/legalVersions";
import { Link } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";

export function LegalConsentGate() {
  const { viewer, run } = useMarketplace();
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const required = viewer?.authProvider === "clerk" && (
    (viewer.roles.includes("artist") && viewer.onboarding.artist === "complete" && needsArtistLegalReaccept(viewer.legalConsents))
    || (viewer.roles.includes("client") && viewer.onboarding.client === "complete" && needsClientLegalReaccept(viewer.legalConsents))
  );

  if (!required) return null;

  const accept = async () => {
    if (!adultConfirmed || saving) return;
    setSaving(true);
    await run(async (backend) => {
      await backend.market.acceptTerms();
      return true;
    });
    setSaving(false);
  };

  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent
        className="[&>button]:hidden"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Review updated legal documents</DialogTitle>
          <DialogDescription>
            To continue using your Cultgig account, review and accept the current versions.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm leading-6 text-ink">
          <p>
            Read the <Link className="text-brand underline" to="/terms">Terms</Link>,{" "}
            <Link className="text-brand underline" to="/privacy">Privacy Policy</Link>
            {viewer.roles.includes("client") && (
              <> and <Link className="text-brand underline" to="/client-agreement">Client Agreement</Link></>
            )}
            {viewer.roles.includes("artist") && (
              <> and <Link className="text-brand underline" to="/artist-agreement">Artist Agreement</Link></>
            )}.
            These pages are drafts pending legal review.
          </p>
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              checked={adultConfirmed}
              onChange={(event) => setAdultConfirmed(event.target.checked)}
              className="mt-1 size-4 accent-brand"
            />
            <span>
              I am 18 or above and accept the Terms, Privacy Policy
              {viewer.roles.includes("client") && " and Client Agreement"}
              {viewer.roles.includes("artist") && " and Artist Agreement"}.
            </span>
          </label>
        </div>
        <DialogFooter>
          <Button onClick={() => void accept()} disabled={!adultConfirmed || saving} loading={saving}>
            Accept and continue
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

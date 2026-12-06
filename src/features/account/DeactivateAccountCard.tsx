import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, SectionCard } from "@/components/shared/primitives";
import { toUserMessage } from "@/domain/errors";
import { useSignOut } from "@/features/auth/useSignOut";
import { useMarketplace } from "@/state/MarketplaceContext";

const CONFIRM_WORD = "DEACTIVATE";

/** Deactivation keeps booking and payment records. Deleting the account is the separate, final path. */
export function DeactivateAccountCard() {
  const { backend, viewer } = useMarketplace();
  const signOut = useSignOut();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState("");

  const deactivate = async () => {
    setBusy(true);
    setBlocked("");
    try {
      await backend.market.requestDeactivation();
    } catch (reason) {
      // Names the bookings in the way, so the person knows what to finish first.
      setBlocked(toUserMessage(reason, "We couldn't deactivate your account. Try again in a moment."));
      setBusy(false);
      return;
    }
    setBusy(false);
    await signOut();
  };

  const isClient = viewer?.roles.includes("client");
  return (
    <SectionCard
      title="Deactivate account"
      description={`Pauses your account without erasing it. ${isClient ? "Your open gigs are closed and applicants are told, and your pending offers are withdrawn. " : ""}Your artist profile is hidden. Bookings and payment records are kept for accounting. Contact support to come back.`}
    >
      <Field id="deactivate-confirm" label={`Type ${CONFIRM_WORD} to confirm`}>
        <Input id="deactivate-confirm" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />
      </Field>
      {blocked && (
        <p role="alert" className="mt-3 rounded-lg border border-status-error-border bg-status-error-soft p-3 type-body-sm text-ink">
          {blocked}
        </p>
      )}
      <Button className="mt-3" variant="outline" disabled={typed !== CONFIRM_WORD || busy} loading={busy} onClick={() => void deactivate()}>
        Deactivate my account
      </Button>
    </SectionCard>
  );
}

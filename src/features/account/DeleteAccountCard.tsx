import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, SectionCard } from "@/components/shared/primitives";
import { useSignOut } from "@/features/auth/useSignOut";
import { useMarketplace } from "@/state/MarketplaceContext";

const CONFIRM_WORD = "DELETE";

export function DeleteAccountCard() {
  const { run } = useMarketplace();
  const signOut = useSignOut();
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    setBusy(true);
    const deleted = await run(async (b) => {
      await b.market.deleteAccount();
      return true;
    });
    setBusy(false);
    // Clears this browser's session; the account itself is already gone.
    if (deleted) await signOut();
  };

  return (
    <SectionCard title="Delete account" description="This can't be undone. Your sign-in, account name, email, phone, city and payout method are removed, and your artist profile is hidden. Messages, reviews and records of bookings and payments are kept. Finish active bookings and payouts first.">
      <Field id="delete-confirm" label={`Type ${CONFIRM_WORD} to confirm`}>
        <Input id="delete-confirm" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />
      </Field>
      <Button className="mt-3" variant="destructive" disabled={typed !== CONFIRM_WORD || busy} onClick={() => void remove()}>
        {busy ? "Deleting…" : "Delete my account"}
      </Button>
    </SectionCard>
  );
}

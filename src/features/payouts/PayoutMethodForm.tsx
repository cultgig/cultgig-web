import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { Field, SectionCard } from "@/components/shared/primitives";
import { ErrorState, ListSkeleton } from "@/components/shared/states";
import { isDemoMode } from "@/config/env";
import { toUserMessage } from "@/domain/errors";
import { normalisePayoutMethod, type PayoutMethodInput } from "@/domain/payouts";
import type { PayoutSettings } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate } from "@/utils/format";

export function usePayoutSettings() {
  const { backend } = useMarketplace();
  const [settings, setSettings] = useState<PayoutSettings | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    backend.market.getPayoutSettings().then(setSettings, (failure) => setError(toUserMessage(failure)));
  }, [backend]);
  useEffect(load, [load]);
  return { settings, setSettings, error, load };
}

const EMPTY = { upiId: "", accountHolder: "", accountNumber: "", ifsc: "" };

/** Add or replace the one payout method. The saved value never comes back, only its mask. */
export function PayoutMethodForm() {
  const { run } = useMarketplace();
  const { settings, setSettings, error, load } = usePayoutSettings();
  const [kind, setKind] = useState<PayoutMethodInput["kind"]>("upi");
  const [values, setValues] = useState(EMPTY);
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);

  if (error) return <ErrorState description={error} onRetry={load} />;
  if (!settings) return <ListSkeleton count={2} />;

  const set = (key: keyof typeof EMPTY) => (event: { target: { value: string } }) => {
    setValues((current) => ({ ...current, [key]: event.target.value }));
    setProblem("");
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    let method: PayoutMethodInput;
    try {
      method = normalisePayoutMethod(kind === "upi"
        ? { kind, upiId: values.upiId }
        : { kind, accountHolder: values.accountHolder, accountNumber: values.accountNumber, ifsc: values.ifsc });
    } catch (failure) {
      setProblem(toUserMessage(failure));
      return;
    }
    setSaving(true);
    const saved = await run((b) => b.market.savePayoutMethod(method), { success: "Payout method saved" });
    setSaving(false);
    if (saved) {
      setSettings(saved);
      setValues(EMPTY);
    }
  };

  return (
    <SectionCard title="Payout method" description="Where Cultgig pays you after a completed booking. UPI is quickest.">
      <div className="space-y-4">
        {isDemoMode && <NoticeBanner title="This is the demo">Don't enter real details. No money moves here.</NoticeBanner>}
        <p className="type-body-sm text-ink">
          {settings.method
            ? <>Saved: <span className="font-semibold">{settings.method.masked}</span> (updated {formatDate(settings.method.updatedAt)})</>
            : "You haven't added a payout method yet."}
        </p>
        <ToggleGroup type="single" value={kind} onValueChange={(next) => next && setKind(next as PayoutMethodInput["kind"])} aria-label="Payout method type" className="justify-start">
          <ToggleGroupItem value="upi">UPI ID</ToggleGroupItem>
          <ToggleGroupItem value="bank">Bank account</ToggleGroupItem>
        </ToggleGroup>
        <form onSubmit={(event) => void save(event)} className="space-y-4" noValidate>
          {kind === "upi" ? (
            <Field id="pm-upi" label="UPI ID" hint="For example name@bank">
              <Input id="pm-upi" value={values.upiId} onChange={set("upiId")} autoComplete="off" autoCapitalize="none" spellCheck={false} />
            </Field>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="pm-holder" label="Account holder name" className="sm:col-span-2">
                <Input id="pm-holder" value={values.accountHolder} onChange={set("accountHolder")} autoComplete="off" />
              </Field>
              <Field id="pm-number" label="Account number">
                <Input id="pm-number" value={values.accountNumber} onChange={set("accountNumber")} inputMode="numeric" autoComplete="off" />
              </Field>
              <Field id="pm-ifsc" label="IFSC code">
                <Input id="pm-ifsc" value={values.ifsc} onChange={set("ifsc")} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
              </Field>
            </div>
          )}
          {problem && <p role="alert" className="type-body-sm text-status-error">{problem}</p>}
          {!isDemoMode && (
            <p className="type-caption text-ink-secondary">
              Stored encrypted. Only a Cultgig admin can see it, when paying you, and every view is recorded.
            </p>
          )}
          <Button type="submit" disabled={saving}>{saving ? "Saving…" : settings.method ? "Replace payout method" : "Save payout method"}</Button>
        </form>
      </div>
    </SectionCard>
  );
}

import { indianCityStates } from "@/domain/locations";
import { focusFirstInvalid } from "@/lib/focus";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, StepProgress } from "@/components/shared/primitives";
import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { OptionCards } from "@/components/shared/OptionCards";
import { categoryLabel } from "@/data/categories";
import { ErrorState, PageSkeleton } from "@/components/shared/states";
import {
  CITY_OTHER,
  CLIENT_CITY_CHOICES,
  CLIENT_ONBOARDING_STEP_LABELS,
  CLIENT_QUESTIONS,
  CLIENT_QUICK_QUESTION_KEYS,
  CLIENT_STATES,
  CLIENT_TYPES,
  CLIENT_TYPES_WITH_ORGANISATION,
  OTHER_CITY_MAX,
  OTHER_CITY_MIN,
  clientOptionLabel,
  validOtherCity,
  type ClientQuestionKey,
  type ClientType,
} from "@/domain/clientOnboardingQuestions";
import { ONBOARDING_CATEGORIES } from "@/domain/onboardingQuestions";
import { toUserMessage } from "@/domain/errors";
import { useOnline } from "@/hooks/useOnline";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link, Navigate, safeNextPath, useRouter } from "@/lib/router";
import { queryKeys, useClientOnboarding } from "@/services/queries";
import type { ClientOnboardingProgress } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";

const TOTAL = CLIENT_ONBOARDING_STEP_LABELS.length;
const selectClass = "h-11 w-full rounded-lg border border-line bg-surface px-3 type-body text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

const optionsFor = (key: ClientQuestionKey) =>
  CLIENT_QUESTIONS[key].options.map((value) => ({ value, label: key === "c2" ? categoryLabel(value) : clientOptionLabel(key, value) }));

interface Draft {
  displayName: string;
  clientType: string;
  organisationName: string;
  cityChoice: string;
  cityOther: string;
  state: string;
  quick: Record<string, string | string[]>;
  categories: string[];
  budgetBand: string;
  firstEventDate: string;
  accepted: boolean;
}

function draftFrom(progress: ClientOnboardingProgress, fallbackName: string): Draft {
  const a = progress.answers;
  return {
    displayName: a.displayName || fallbackName,
    clientType: a.clientType ?? "",
    organisationName: a.organisationName,
    cityChoice: a.cityChoice,
    cityOther: a.cityChoice === CITY_OTHER ? a.city : "",
    state: a.cityChoice === CITY_OTHER ? a.state : "",
    quick: a.quickAnswers,
    categories: a.categories,
    budgetBand: a.budgetBand ?? "",
    firstEventDate: a.firstEventDate,
    accepted: a.termsAccepted,
  };
}

/** What the server expects for each step, or the field errors that stop us sending it. */
function payloadFor(step: number, d: Draft): { data?: Record<string, unknown>; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  switch (step) {
    case 1:
      return { data: { role: "client" }, errors };
    case 2: {
      if (!d.displayName.trim()) errors.displayName = "Enter your name.";
      if (!d.clientType) errors.clientType = "Choose who you are hiring for.";
      if (CLIENT_TYPES_WITH_ORGANISATION.includes(d.clientType as ClientType) && !d.organisationName.trim()) errors.organisationName = "Add the organisation's name.";
      if (!d.cityChoice) errors.city = "Choose your city.";
      if (d.cityChoice === CITY_OTHER) {
        if (!validOtherCity(d.cityOther)) errors.cityOther = `Use ${OTHER_CITY_MIN} to ${OTHER_CITY_MAX} letters. No numbers or symbols.`;
        if (!d.state) errors.state = "Choose your state.";
      }
      if (Object.keys(errors).length) return { errors };
      const other = d.cityChoice === CITY_OTHER;
      return {
        errors,
        data: {
          displayName: d.displayName.trim(),
          clientType: d.clientType,
          ...(CLIENT_TYPES_WITH_ORGANISATION.includes(d.clientType as ClientType) ? { organisationName: d.organisationName.trim() } : {}),
          city: d.cityChoice,
          ...(other ? { cityOther: d.cityOther.trim(), state: d.state } : {}),
        },
      };
    }
    case 3:
      return { errors, data: { quickAnswers: Object.fromEntries(Object.entries(d.quick).filter(([, v]) => (Array.isArray(v) ? v.length : v))) } };
    case 4: {
      if (d.firstEventDate && d.firstEventDate < new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)) errors.firstEventDate = "Choose a date that has not passed.";
      if (Object.keys(errors).length) return { errors };
      return { errors, data: { categories: d.categories, ...(d.budgetBand ? { budgetBand: d.budgetBand } : {}), ...(d.firstEventDate ? { firstEventDate: d.firstEventDate } : {}) } };
    }
    default:
      if (!d.accepted) errors.accepted = "Accept the Terms, Privacy Policy and Client Agreement to continue.";
      return Object.keys(errors).length ? { errors } : { errors, data: { acceptTerms: true } };
  }
}

export function ClientOnboardingPage() {
  usePageMeta("Set up your client account");
  const { viewer, backend, refresh } = useMarketplace();
  const { navigate, query } = useRouter();
  const queryClient = useQueryClient();
  const online = useOnline();
  const progressQuery = useClientOnboarding();
  const [step, setStep] = useState(1);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const reached = useRef<number[]>([]);
  const lastSaved = useRef("");
  const heading = useRef<HTMLHeadingElement>(null);
  const initialised = useRef(false);

  // Resume from the server step, once. Later server data never overwrites what the person is typing.
  useEffect(() => {
    if (initialised.current || !progressQuery.data || !viewer) return;
    initialised.current = true;
    reached.current = progressQuery.data.completedSteps;
    setStep(progressQuery.data.step);
    setDraft(draftFrom(progressQuery.data, viewer.displayName));
  }, [progressQuery.data, viewer]);

  useEffect(() => {
    if (initialised.current) heading.current?.focus();
  }, [step]);

  const store = useCallback((progress: ClientOnboardingProgress) => {
    reached.current = progress.completedSteps;
    queryClient.setQueryData(queryKeys.clientOnboarding(viewer?.id ?? null), progress);
  }, [queryClient, viewer?.id]);

  const canSave = (target: number) => Array.from({ length: target - 1 }, (_, i) => i + 1).every((s) => reached.current.includes(s));

  /** Saves one step. Returns the new progress, or null when it could not be saved. */
  const save = useCallback(async (target: number, d: Draft, complete = false): Promise<ClientOnboardingProgress | null> => {
    const { data, errors: found } = payloadFor(target, d);
    if (!data) {
      setErrors(found);
      return null;
    }
    try {
      const progress = await backend.market.saveClientOnboarding({ step: target, data }, complete);
      store(progress);
      setFailure(null);
      setSaved("Saved");
      lastSaved.current = JSON.stringify([target, data]);
      return progress;
    } catch (reason) {
      setFailure(toUserMessage(reason, "We couldn't save that. Check your connection and try again."));
      return null;
    }
  }, [backend, store]);

  // Autosave when focus leaves the form. Skipped when nothing changed or the step is not valid yet.
  const autosave = useCallback(async () => {
    if (!draft || busy || !online || !canSave(step)) return;
    const { data } = payloadFor(step, draft);
    if (!data || lastSaved.current === JSON.stringify([step, data])) return;
    await save(step, draft);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, busy, online, step, save]);

  const savedTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    if (!saved) return;
    clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSaved(""), 3000);
    return () => clearTimeout(savedTimer.current);
  }, [saved]);

  const bundledState = (indianCityStates as Record<string, string | undefined>)[draft?.cityChoice ?? ""];
  const nextPath = safeNextPath(query.get("next"), "/client/dashboard");
  // After a failed Next, land on the first answer that needs fixing.
  useEffect(() => {
    if (Object.keys(errors).length) focusFirstInvalid();
  }, [errors]);

  if (!viewer) return null;
  if (viewer.onboarding.client === "complete" && !query.get("edit") && !busy) return <Navigate to={nextPath} replace />;

  const frame = (body: ReactNode) => (
    <main id="main-content" className="min-h-[calc(100dvh-var(--header-height))] bg-surface-low px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-2xl space-y-6">{body}</div>
    </main>
  );

  if (progressQuery.isPending || (progressQuery.data && !draft)) return frame(<PageSkeleton rows={4} />);
  if (progressQuery.isError || !draft || !progressQuery.data) {
    return frame(<ErrorState title="We couldn't load your setup" description={online ? "Try again in a moment." : "You're offline. Reconnect and try again."} onRetry={() => void progressQuery.refetch()} />);
  }

  const set = (patch: Partial<Draft>) => {
    setDraft({ ...draft, ...patch });
    setErrors({});
  };
  const setQuick = (key: ClientQuestionKey, value: string | string[]) => set({ quick: { ...draft.quick, [key]: value } });

  const goNext = async () => {
    const { errors: found } = payloadFor(step, draft);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    const last = step === TOTAL;
    const progress = await save(step, draft, last);
    if (progress && last) {
      await refresh();
      setBusy(false);
      navigate(nextPath, { replace: true });
      return;
    }
    setBusy(false);
    if (progress) setStep(step + 1);
  };

  const finishLater = async () => {
    setBusy(true);
    if (online && canSave(step)) await save(step, draft);
    setBusy(false);
    navigate("/", { replace: true });
  };

  const isOrganisation = CLIENT_TYPES_WITH_ORGANISATION.includes(draft.clientType as ClientType);
  const today = new Date().toISOString().slice(0, 10);

  return frame(
    <>
      <div className="space-y-1">
        <h1 ref={heading} tabIndex={-1} className="type-h1 text-ink-strong focus:outline-none">
          Set up your client account
        </h1>
        <p className="type-body text-ink-secondary">A few quick answers help us show you the right artists. You can change them later.</p>
      </div>
      <StepProgress steps={[...CLIENT_ONBOARDING_STEP_LABELS]} current={step - 1} />
      {!online && (
        <NoticeBanner tone="warning" title="You're offline">
          Your answers stay on this page. Reconnect to save and continue.
        </NoticeBanner>
      )}
      <div
        className="space-y-5 rounded-2xl border border-line bg-surface p-5 shadow-xs sm:p-7"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) void autosave();
        }}
      >
        <h2 className="type-h2 text-ink">{CLIENT_ONBOARDING_STEP_LABELS[step - 1]}</h2>

        {step === 1 && (
          <OptionCards
            legend="What brings you to Cultgig?"
            options={[{ value: "hiring", label: "I'm hiring artists for an event" }]}
            value="hiring"
            onChange={() => undefined}
            columns={1}
            hint="You can also perform on Cultgig later. Switch roles any time from the menu."
          />
        )}

        {step === 2 && (
          <div className="space-y-5">
            <Field id="co-name" label="Your name" required error={errors.displayName}>
              <Input id="co-name" value={draft.displayName} onChange={(e) => set({ displayName: e.target.value })} autoComplete="name" maxLength={80} />
            </Field>
            <OptionCards
              legend={CLIENT_QUESTIONS.c1.prompt}
              options={CLIENT_TYPES.map((value) => ({ value, label: clientOptionLabel("c1", value) }))}
              value={draft.clientType}
              onChange={(v) => set({ clientType: v as string })}
              error={errors.clientType}
            />
            {isOrganisation && (
              <Field id="co-org" label="Organisation name" required error={errors.organisationName}>
                <Input id="co-org" value={draft.organisationName} onChange={(e) => set({ organisationName: e.target.value })} autoComplete="organization" maxLength={120} />
              </Field>
            )}
            <Field id="co-city" label="City" required error={errors.city}>
              <select id="co-city" className={selectClass} value={draft.cityChoice} onChange={(e) => set({ cityChoice: e.target.value })} autoComplete="address-level2">
                <option value="" disabled>
                  Choose your city
                </option>
                {CLIENT_CITY_CHOICES.map((city) => (
                  <option key={city} value={city}>
                    {city === CITY_OTHER ? "Other city" : city}
                  </option>
                ))}
              </select>
            </Field>
            {draft.cityChoice === CITY_OTHER ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="co-city-other" label="Your city" required error={errors.cityOther} hint={`${OTHER_CITY_MIN} to ${OTHER_CITY_MAX} letters`}>
                  <Input id="co-city-other" value={draft.cityOther} onChange={(e) => set({ cityOther: e.target.value })} maxLength={OTHER_CITY_MAX} />
                </Field>
                <Field id="co-state" label="State" required error={errors.state}>
                  <select id="co-state" className={selectClass} value={draft.state} onChange={(e) => set({ state: e.target.value })}>
                    <option value="" disabled>
                      Choose your state
                    </option>
                    {CLIENT_STATES.map((state) => (
                      <option key={state} value={state}>
                        {state}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            ) : (
              // Shown the moment a city is chosen. It used to wait for the autosave, which pushed
              // the Next button down while it was being clicked and made the click miss.
              bundledState && <p className="type-caption text-ink-secondary">State: {bundledState}</p>
            )}
          </div>
        )}

        {step === 3 && (
          <div className="space-y-6">
            <p className="type-body-sm text-ink-secondary">Every question is optional. Skip any you like.</p>
            {CLIENT_QUICK_QUESTION_KEYS.map((key) => {
              const question = CLIENT_QUESTIONS[key];
              return (
                <OptionCards
                  key={key}
                  legend={question.prompt}
                  options={optionsFor(key)}
                  value={draft.quick[key] ?? (question.kind === "multi" ? [] : "")}
                  onChange={(v) => setQuick(key, v)}
                  multiple={question.kind === "multi"}
                  max={question.maxSelections}
                />
              );
            })}
          </div>
        )}

        {step === 4 && (
          <div className="space-y-6">
            <OptionCards
              legend="Which kinds of artists should we show first?"
              hint="Pre-selected from your answers. Choose up to 3."
              options={ONBOARDING_CATEGORIES.map((value) => ({ value, label: categoryLabel(value) }))}
              value={draft.categories}
              onChange={(v) => set({ categories: v as string[] })}
              multiple
              max={3}
            />
            <OptionCards
              legend="Typical budget per artist (optional)"
              hint="Only used to pre-fill forms. Artists never see it."
              options={optionsFor("c4")}
              value={draft.budgetBand}
              onChange={(v) => set({ budgetBand: v as string })}
            />
            <Field id="co-date" label="First event date (optional)" error={errors.firstEventDate}>
              <Input id="co-date" type="date" min={today} value={draft.firstEventDate} onChange={(e) => set({ firstEventDate: e.target.value })} />
            </Field>
          </div>
        )}

        {step === 5 && (
          <div className="space-y-3">
            <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-line px-4 py-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
              <input type="checkbox" className="mt-1 size-5 shrink-0 accent-brand" checked={draft.accepted} onChange={(e) => set({ accepted: e.target.checked })} aria-describedby={errors.accepted ? "co-terms-error" : undefined} />
              <span className="type-body-sm text-ink">
                I am 18 or above and accept the{" "}
                <Link to="/terms" target="_blank" className="underline">
                  Terms
                </Link>{" "}
                and{" "}
                <Link to="/privacy" target="_blank" className="underline">
                  Privacy Policy
                </Link>
                {" "}and the{" "}
                <Link to="/client-agreement" target="_blank" className="underline">
                  Client Agreement
                </Link>
                .
              </span>
            </label>
            {errors.accepted && (
              <p id="co-terms-error" role="alert" className="type-caption text-status-error">
                {errors.accepted}
              </p>
            )}
          </div>
        )}
      </div>

      {failure && (
        <p role="alert" className="type-body-sm text-status-error">
          {failure}
        </p>
      )}
      <p aria-live="polite" role="status" className="min-h-5 type-caption text-ink-secondary">
        {saved}
      </p>

      <div className="pb-safe sticky bottom-0 -mx-4 flex flex-wrap items-center gap-2 border-t border-line bg-surface-low/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
        <Button variant="ghost" onClick={() => { setErrors({}); setStep(step - 1); }} disabled={step === 1 || busy}>
          <ArrowLeft aria-hidden /> Back
        </Button>
        <Button variant="ghost" onClick={() => void finishLater()} disabled={busy} className="ml-auto">
          Finish later
        </Button>
        <Button onClick={() => void goNext()} disabled={busy || !online} loading={busy}>
          {step === TOTAL ? "Finish" : "Next"} {step < TOTAL && <ArrowRight aria-hidden />}
        </Button>
      </div>
    </>,
  );
}

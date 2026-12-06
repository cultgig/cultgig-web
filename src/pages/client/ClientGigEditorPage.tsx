import { focusFirstInvalidSoon } from "@/lib/focus";
import { formatDate, formatTime24 } from "@/utils/format";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { ArrowLeft, ArrowRight, FloppyDisk } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Field, PageHeader, StepProgress } from "@/components/shared/primitives";
import { NotFoundState } from "@/components/shared/states";
import { categoryLabel, creativeCategories, indianCities } from "@/data/categories";
import { addCalendarDays, istDateOnly } from "@/domain/availability";
import { FEES } from "@/domain/fees";
import { findContactDetails } from "@/domain/masking";
import { createGigPatchSchema, createGigPublishSchema, type GigPostingPatch } from "@/domain/gigPosting";
import { indianCities as bundledCities } from "@/domain/locations";
import { gigDraftPrefill, prefillCategory, useClientPrefill } from "@/features/onboarding/clientPrefill";
import { useOnline } from "@/hooks/useOnline";
import { usePageMeta } from "@/hooks/usePageMeta";
import { useRouter } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { CategorySlug, EventGig } from "@/types/marketplace";

const STEPS = ["What", "When and where", "Budget", "Review"];
const VENUE_LABELS: Record<string, string> = { indoor: "Indoor", outdoor: "Outdoor", both: "Indoor and outdoor", online: "Online" };
const STEP_TITLES = ["What do you need?", "When and where is it?", "What is your budget?", "Review your gig"];
const PATCH_SCHEMA = createGigPatchSchema();

function initialValues(gig?: EventGig, category?: string | null): GigPostingPatch {
  const parsedCategory = creativeCategories.find((item) => item.slug === category)?.slug;
  return {
    title: gig?.title ?? "",
    description: gig?.description ?? "",
    category: gig?.category ?? parsedCategory,
    secondaryCategories: [],
    city: bundledCities.find((city) => city === gig?.city),
    venueType: gig?.venueType ?? "indoor",
    eventDate: gig?.eventDate ?? "",
    startTime: gig?.startTime ?? "19:00",
    durationHours: Number.parseInt(gig?.durationSummary ?? "", 10) || undefined,
    budgetMinPaise: gig?.budgetMinInr == null ? undefined : Math.round(gig.budgetMinInr * 100),
    budgetMaxPaise: gig?.budgetMaxInr == null ? undefined : Math.round(gig.budgetMaxInr * 100),
    headcount: gig?.headcount ?? gig?.artistsNeeded ?? 1,
  };
}

function rupees(paise: number | undefined): string {
  return paise === undefined ? "—" : `₹${(paise / 100).toLocaleString("en-IN")}`;
}

function restoredDraft(key: string): { gigId?: string; values: GigPostingPatch } | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const saved: unknown = JSON.parse(raw);
    if (!saved || typeof saved !== "object") return null;
    const record = saved as Record<string, unknown>;
    if (!record.values || typeof record.values !== "object") return null;
    const parsedValues = PATCH_SCHEMA.safeParse(record.values);
    if (!parsedValues.success) return null;
    return {
      ...(typeof record.gigId === "string" ? { gigId: record.gigId } : {}),
      values: parsedValues.data,
    };
  } catch {
    return null;
  }
}

export default function ClientGigEditorPage({ gigId }: { gigId?: string }) {
  const { gigs, viewer, backend, refresh } = useMarketplace();
  const { navigate, query } = useRouter();
  const existing = gigId ? gigs.find((gig) => gig.id === gigId && gig.clientId === viewer?.id) : undefined;
  const storageKey = `cultgig:gig-draft:${viewer?.id ?? "guest"}:${gigId ?? "new"}`;
  const restored = useMemo(() => restoredDraft(storageKey), [storageKey]);
  const baseValues = useMemo(() => initialValues(existing, query.get("category")), [existing, query]);
  const [persistedGigId, setPersistedGigId] = useState(gigId ?? restored?.gigId);
  const [step, setStep] = useState(0);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const shownStep = useRef(0);
  const [focusRequest, setFocusRequest] = useState(0);
  const [savedLabel, setSavedLabel] = useState("");
  const online = useOnline();
  const [saving, setSaving] = useState(false);
  const [facetRange, setFacetRange] = useState<{ minPaise: number; maxPaise: number; p25Paise?: number } | null>(null);
  const [facetError, setFacetError] = useState("");
  const prefill = useClientPrefill();
  const prefilled = useRef(false);
  const lastStep = useRef(0);
  const today = istDateOnly(new Date());
  const minimumEventDate = addCalendarDays(today, 2);
  const isLive = Boolean(existing && existing.status !== "draft");
  const form = useForm<GigPostingPatch>({
    resolver: zodResolver(PATCH_SCHEMA),
    defaultValues: restored?.values ?? baseValues,
    mode: "onBlur",
  });
  const values = useWatch({ control: form.control });

  usePageMeta(gigId ? "Edit gig" : "Post a gig");

  useEffect(() => {
    if (gigId || !prefill || prefilled.current || restored) return;
    prefilled.current = true;
    const onboarding = gigDraftPrefill(prefill, {
      city: form.getValues("city") ?? "",
      eventType: "",
      budgetMode: "range",
      budgetMinInr: null,
      budgetMaxInr: null,
    });
    const category = prefillCategory(prefill);
    const city = bundledCities.find((candidate) => candidate === onboarding.city);
    if (city) form.setValue("city", city, { shouldDirty: false });
    if (category && !query.get("category")) form.setValue("category", category, { shouldDirty: false });
    if (typeof onboarding.budgetMinInr === "number") {
      form.setValue("budgetMinPaise", Math.round(onboarding.budgetMinInr * 100), { shouldDirty: false });
    }
    if (typeof onboarding.budgetMaxInr === "number") {
      form.setValue("budgetMaxPaise", Math.round(onboarding.budgetMaxInr * 100), { shouldDirty: false });
    }
  }, [form, gigId, prefill, query, restored]);

  useEffect(() => {
    if (!values) return;
    localStorage.setItem(storageKey, JSON.stringify({ gigId: persistedGigId, values }));
  }, [persistedGigId, storageKey, values]);

  useEffect(() => {
    const category = form.getValues("category");
    const city = form.getValues("city");
    if (!category || !city) {
      setFacetRange(null);
      setFacetError("");
      return;
    }
    let active = true;
    void backend.market.getSearchFacets({ category, city })
      .then((facets) => {
        if (!active) return;
        setFacetRange(facets.priceRange);
        setFacetError("");
      })
      .catch(() => {
        if (!active) return;
        setFacetRange(null);
        setFacetError("Artist price guidance is temporarily unavailable.");
      });
    return () => { active = false; };
  }, [backend, values?.category, values?.city]);

  const saveDraft = useCallback(async () => {
    const full = form.getValues();
    const changed = form.formState.dirtyFields;
    const patch: GigPostingPatch = isLive ? {
      ...(changed.description ? { description: full.description } : {}),
      ...(changed.budgetMinPaise ? { budgetMinPaise: full.budgetMinPaise } : {}),
      ...(changed.budgetMaxPaise ? { budgetMaxPaise: full.budgetMaxPaise } : {}),
      ...(changed.durationHours ? { durationHours: full.durationHours } : {}),
      ...(changed.category ? { category: full.category } : {}),
      ...(changed.secondaryCategories ? { secondaryCategories: full.secondaryCategories } : {}),
      ...(changed.eventDate ? { eventDate: full.eventDate } : {}),
    } : full;
    if (Object.keys(patch).length === 0) return;
    const badTitle = patch.title && findContactDetails(patch.title).length > 0;
    const badDescription = patch.description && findContactDetails(patch.description).length > 0;
    if (badTitle || badDescription) {
      const message = "Please keep contact details out of your gig — they unlock after the booking is confirmed";
      if (badTitle) form.setError("title", { type: "server", message });
      if (badDescription) form.setError("description", { type: "server", message });
      return;
    }
    setSaving(true);
    try {
      const result = await backend.market.saveGigDraft(patch, persistedGigId);
      setPersistedGigId(result.id);
      localStorage.setItem(storageKey, JSON.stringify({ gigId: result.id, values: patch }));
      await refresh();
      setSavedLabel("Draft saved");
      window.setTimeout(() => setSavedLabel(""), 3_000);
      form.clearErrors(["title", "description"]);
    } catch (error) {
      const message = error instanceof Error ? error.message : "The draft could not be saved.";
      if (message.toLowerCase().includes("contact")) {
        const titleHasContact = Boolean(patch.title && findContactDetails(patch.title).length);
        form.setError(titleHasContact ? "title" : "description", { type: "server", message });
      } else {
        setSavedLabel("Draft save failed. Your typing is stored on this device.");
      }
    } finally {
      setSaving(false);
    }
  }, [backend.market, form, isLive, persistedGigId, refresh, storageKey]);

  useEffect(() => {
    const interval = window.setInterval(() => void saveDraft(), 20_000);
    return () => window.clearInterval(interval);
  }, [saveDraft]);

  // After a failed Next, focus goes to the first field with a problem, once its error has rendered.
  useEffect(() => (focusRequest ? focusFirstInvalidSoon() : undefined), [focusRequest]);

  // Moving between steps puts focus on the new step's heading, so keyboard and screen reader users start at the top of it.
  useEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    stepHeading.current?.focus();
  }, [step]);

  useEffect(() => {
    if (lastStep.current === step) return;
    lastStep.current = step;
    void saveDraft();
  }, [saveDraft, step]);

  if (gigId && !existing) {
    return <NotFoundState title="Gig not found" description="It may have been deleted, or it belongs to another account." backTo="/client/gigs" backLabel="My gigs" />;
  }

  const stepFields: Array<Array<keyof GigPostingPatch>> = [
    ["title", "description", "category"],
    ["city", "venueType", "eventDate", "startTime", "durationHours", "headcount"],
    ["budgetMinPaise", "budgetMaxPaise"],
    [],
  ];

  /** What is missing on a step, each tied to the field to fix, so the message appears beside it. */
  const stepProblems = (index: number): Array<[keyof GigPostingPatch, string]> => {
    const current = form.getValues();
    if (index === 0) {
      return [
        ...(String(current.title ?? "").trim().length < 10 ? [["title", "Use a title of at least 10 characters."] as [keyof GigPostingPatch, string]] : []),
        ...(!current.category ? [["category", "Choose a category."] as [keyof GigPostingPatch, string]] : []),
        ...(String(current.description ?? "").trim().length < 40 ? [["description", "Describe the event in at least 40 characters."] as [keyof GigPostingPatch, string]] : []),
      ];
    }
    if (index === 1) {
      return [
        ...(!current.city ? [["city", "Choose a city."] as [keyof GigPostingPatch, string]] : []),
        ...(!current.eventDate ? [["eventDate", "Choose the event date."] as [keyof GigPostingPatch, string]] : []),
        ...(!current.durationHours ? [["durationHours", "Add the event duration."] as [keyof GigPostingPatch, string]] : []),
      ];
    }
    if (index === 2) {
      return [
        ...(current.budgetMinPaise === undefined ? [["budgetMinPaise", "Add the lowest amount you would pay."] as [keyof GigPostingPatch, string]] : []),
        ...(current.budgetMaxPaise === undefined ? [["budgetMaxPaise", "Add the highest amount you would pay."] as [keyof GigPostingPatch, string]] : []),
        ...(current.budgetMinPaise !== undefined && current.budgetMaxPaise !== undefined && current.budgetMinPaise > current.budgetMaxPaise ? [["budgetMaxPaise", "The maximum can't be below the minimum."] as [keyof GigPostingPatch, string]] : []),
      ];
    }
    return [];
  };

  const next = async () => {
    const fields = stepFields[step] ?? [];
    // On a problem, focus goes to the first field that needs fixing.
    const valid = await form.trigger(fields);
    if (!valid) {
      setFocusRequest((value) => value + 1);
      const error = Object.values(form.formState.errors)[0]?.message;
      if (typeof error === "string") setSavedLabel(error);
      return;
    }
    const problems = stepProblems(step);
    if (problems.length) {
      for (const [field, message] of problems) form.setError(field, { type: "manual", message });
      setFocusRequest((value) => value + 1);
      setSavedLabel(problems.length === 1 ? problems[0]![1] : `${problems.length} things need a look. ${problems[0]![1]}`);
      return;
    }
    setSavedLabel("");
    setStep((current) => Math.min(STEPS.length - 1, current + 1));
    window.scrollTo({ top: 0 });
  };

  const publish = async () => {
    if (isLive) {
      const full = form.getValues();
      const changed = form.formState.dirtyFields;
      const patch: GigPostingPatch = {
        ...(changed.description ? { description: full.description } : {}),
        ...(changed.budgetMinPaise ? { budgetMinPaise: full.budgetMinPaise } : {}),
        ...(changed.budgetMaxPaise ? { budgetMaxPaise: full.budgetMaxPaise } : {}),
        ...(changed.durationHours ? { durationHours: full.durationHours } : {}),
        ...(changed.category ? { category: full.category } : {}),
        ...(changed.secondaryCategories ? { secondaryCategories: full.secondaryCategories } : {}),
        ...(changed.eventDate ? { eventDate: full.eventDate } : {}),
      };
      setSaving(true);
      try {
        await backend.market.saveGigDraft(patch, persistedGigId);
        const refreshed = await refresh();
        if (!refreshed) {
          setSavedLabel("Changes were saved, but the gig list couldn't refresh. Reload before leaving this page.");
          return;
        }
        localStorage.removeItem(storageKey);
        navigate(`/client/gigs/${persistedGigId}`, { replace: true });
      } catch (error) {
        setSavedLabel(error instanceof Error ? error.message : "The gig could not be updated.");
      } finally {
        setSaving(false);
      }
      return;
    }
    const parsed = createGigPublishSchema().safeParse(form.getValues());
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (issue?.path[0]) {
        form.setError(issue.path[0] as keyof GigPostingPatch, { type: "schema", message: issue.message });
      }
      setSavedLabel(issue?.message ?? "Complete the required fields before publishing.");
      const field = issue?.path[0];
      const firstStep = field === "title" || field === "description" || field === "category"
        ? 0
        : field === "city" || field === "venueType" || field === "eventDate" || field === "startTime" || field === "durationHours" || field === "headcount"
          ? 1
          : 2;
      setStep(firstStep);
      return;
    }
    const hasContact = [parsed.data.title, parsed.data.description].some((text) => findContactDetails(text).length > 0);
    if (hasContact) {
      const message = "Please keep contact details out of your gig — they unlock after the booking is confirmed";
      if (findContactDetails(parsed.data.title).length) form.setError("title", { type: "masking", message });
      if (findContactDetails(parsed.data.description).length) form.setError("description", { type: "masking", message });
      setStep(0);
      return;
    }
    setSaving(true);
    try {
      const saved = await backend.market.saveGigDraft(parsed.data, persistedGigId);
      const result = await backend.market.publishGig(saved.id);
      const refreshed = await refresh();
      if (!refreshed) {
        setPersistedGigId(result.id);
        setSavedLabel("Your gig was published, but the list couldn't refresh. Reload to view it.");
        return;
      }
      localStorage.removeItem(storageKey);
      navigate(`/client/gigs/${result.id}`, { replace: true });
    } catch (error) {
      const message = error instanceof Error ? error.message : "The gig could not be published.";
      setSavedLabel(message);
      if (message.toLowerCase().includes("contact")) {
        const titleHasContact = findContactDetails(parsed.data.title).length > 0;
        form.setError(titleHasContact ? "title" : "description", { type: "server", message });
        setStep(0);
      }
    } finally {
      setSaving(false);
    }
  };

  const titleError = form.formState.errors.title?.message;
  const descriptionError = form.formState.errors.description?.message;
  const budgetIsLow = Boolean(
    facetRange?.p25Paise !== undefined
    && values?.budgetMaxPaise !== undefined
    && values.budgetMaxPaise < facetRange.p25Paise,
  );
  const durationText = values?.durationHours ? `${values.durationHours} hour${values.durationHours === 1 ? "" : "s"}` : "Duration not set";
  const previewCategories = [values?.category, ...(values?.secondaryCategories ?? [])]
    .filter((category): category is CategorySlug => Boolean(category));

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader title={gigId ? `Edit: ${existing?.title}` : "Post a gig"} description="Write a clear brief to help artists decide if your event is right for them." />
      <StepProgress steps={STEPS} current={step} />
      <div className="space-y-5 rounded-2xl border border-line bg-surface p-5 shadow-xs sm:p-7">
        <h2 ref={stepHeading} tabIndex={-1} className="type-h2 text-ink focus:outline-none">{STEP_TITLES[step]}</h2>
        {step === 0 && (
          <div className="grid gap-4">
            <Field id="gig-title" label="Gig title" required error={titleError} hint="10–80 characters.">
              <Input id="gig-title" maxLength={80} {...form.register("title")} />
            </Field>
            <Field id="gig-category" label="Category" required error={form.formState.errors.category?.message}>
              <Select value={values?.category ?? ""} onValueChange={(value) => {
                form.setValue("category", value as CategorySlug, { shouldDirty: true, shouldValidate: true });
                form.setValue("secondaryCategories", (values?.secondaryCategories ?? []).filter((category) => category !== value), { shouldDirty: true });
              }} disabled={isLive}>
                <SelectTrigger id="gig-category"><SelectValue placeholder="Choose a category" /></SelectTrigger>
                <SelectContent>{creativeCategories.map((item) => <SelectItem key={item.slug} value={item.slug}>{item.label}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field id="gig-secondary-categories" label="Other relevant categories" hint="Optional. Choose up to 2.">
              <div className="grid gap-2 sm:grid-cols-2">
                {creativeCategories.filter((item) => item.slug !== values?.category).map((item) => {
                  const selected = values?.secondaryCategories ?? [];
                  const checked = selected.includes(item.slug);
                  return (
                    <label key={item.slug} className="flex items-center gap-2 touch:min-h-11 type-body-sm text-ink">
                      <Checkbox
                        checked={checked}
                        disabled={isLive || (!checked && selected.length >= 2)}
                        onCheckedChange={(nextChecked) => {
                          const next = nextChecked
                            ? [...selected, item.slug]
                            : selected.filter((category) => category !== item.slug);
                          form.setValue("secondaryCategories", next, { shouldDirty: true, shouldValidate: true });
                        }}
                      />
                      {item.label}
                    </label>
                  );
                })}
              </div>
            </Field>
            <Field id="gig-description" label="Description" required error={descriptionError} hint="40–2,000 characters. Include the occasion, audience, mood and expectations.">
              <Textarea id="gig-description" rows={7} maxLength={2_000} {...form.register("description")} />
            </Field>
          </div>
        )}

        {step === 1 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="gig-city" label="City" required error={form.formState.errors.city?.message}>
              <Select value={values?.city ?? ""} onValueChange={(value) => {
                const city = bundledCities.find((candidate) => candidate === value);
                if (city) form.setValue("city", city, { shouldDirty: true, shouldValidate: true });
              }} disabled={isLive}>
                <SelectTrigger id="gig-city"><SelectValue placeholder="Choose a city" /></SelectTrigger>
                <SelectContent>{indianCities.map((city) => <SelectItem key={city} value={city}>{city}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field id="gig-venue" label="Venue type" required error={form.formState.errors.venueType?.message}>
              <Select value={values?.venueType ?? "indoor"} onValueChange={(value) => form.setValue("venueType", value as NonNullable<GigPostingPatch["venueType"]>, { shouldDirty: true })} disabled={isLive}>
                <SelectTrigger id="gig-venue"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="indoor">Indoor</SelectItem><SelectItem value="outdoor">Outdoor</SelectItem>
                  <SelectItem value="both">Indoor and outdoor</SelectItem><SelectItem value="online">Online</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field id="gig-date" label="Event date" required error={form.formState.errors.eventDate?.message} hint="At least 2 days from today and within the next 18 months.">
              <Input id="gig-date" type="date" min={minimumEventDate} disabled={isLive} {...form.register("eventDate")} />
            </Field>
            <Field id="gig-time" label="Start time (IST)" required error={form.formState.errors.startTime?.message}>
              <Input id="gig-time" type="time" disabled={isLive} {...form.register("startTime")} />
            </Field>
            <Field id="gig-duration" label="Duration (hours)" required error={form.formState.errors.durationHours?.message}>
              <Input id="gig-duration" type="number" min={1} max={24} step={1} {...form.register("durationHours", { setValueAs: (value: string) => value === "" ? undefined : Number(value) })} />
            </Field>
            <Field id="gig-headcount" label="Artists needed" error={form.formState.errors.headcount?.message}>
              <Input id="gig-headcount" type="number" min={1} max={50} step={1} disabled={isLive} {...form.register("headcount", { setValueAs: (value: string) => value === "" ? undefined : Number(value) })} />
            </Field>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <p className="type-body-sm text-ink-secondary">Set the amount you want artists to quote. You can compare their proposals before booking.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="gig-budget-min" label="Minimum budget (₹)" required error={form.formState.errors.budgetMinPaise?.message}>
                <Input id="gig-budget-min" type="number" min={500} step={1} disabled={isLive} {...form.register("budgetMinPaise", { setValueAs: (value: string) => value === "" ? undefined : Math.round(Number(value) * 100) })} />
              </Field>
              <Field id="gig-budget-max" label="Maximum budget (₹)" required error={form.formState.errors.budgetMaxPaise?.message}>
                <Input id="gig-budget-max" type="number" min={500} step={1} {...form.register("budgetMaxPaise", { setValueAs: (value: string) => value === "" ? undefined : Math.round(Number(value) * 100) })} />
              </Field>
            </div>
            {facetRange && <p className="rounded-lg bg-surface-low p-3 type-body-sm text-ink-secondary">Artists in {values?.city} charging in {categoryLabel(values?.category ?? "music-and-bands")}: {rupees(facetRange.minPaise)}–{rupees(facetRange.maxPaise)}.</p>}
            {budgetIsLow && <p className="rounded-lg bg-status-warning-soft p-3 type-body-sm text-status-warning">This is below the 25th percentile for artists in this category and city. You may receive fewer applications.</p>}
            {facetError && <p className="type-body-sm text-ink-secondary">{facetError}</p>}
            <p className="rounded-lg border border-line p-3 type-body-sm text-ink-secondary">
              Artists quote the amount they want. Cultgig adds a {FEES.clientFeeRate * 100}% service fee (minimum ₹{FEES.clientFeeMinPaise / 100}) at checkout.
            </p>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-5">
            <article className="space-y-3 rounded-xl border border-line bg-surface p-5" aria-label="Artist preview">
              <p className="type-label text-ink-secondary">
                {previewCategories.map(categoryLabel).join(" · ") || "Category"}
              </p>
              <h3 className="type-h3 text-ink">{values?.title || "Your gig title"}</h3>
              <p className="whitespace-pre-line type-body text-ink-secondary">{values?.description || "Your event description will appear here."}</p>
              <p className="type-body-sm text-ink-secondary">
                {[values?.city, values?.eventDate ? formatDate(values.eventDate) : "", values?.startTime ? formatTime24(values.startTime) : "", durationText].filter(Boolean).join(" · ")}
              </p>
              <p className="type-body-sm text-ink-secondary">{rupees(values?.budgetMinPaise)}–{rupees(values?.budgetMaxPaise)} · {values?.headcount ?? 1} artist{(values?.headcount ?? 1) === 1 ? "" : "s"}</p>
            </article>
            <ul className="divide-y divide-line rounded-xl border border-line px-4">
              {([
                ["What", [values?.title, ...previewCategories.map(categoryLabel), values?.description].filter(Boolean).join(" · "), 0],
                ["When and where", [values?.eventDate ? formatDate(values.eventDate) : "", values?.startTime ? formatTime24(values.startTime) : "", values?.city, values?.venueType ? VENUE_LABELS[values.venueType] : "", durationText].filter(Boolean).join(" · "), 1],
                ["Budget", `${rupees(values?.budgetMinPaise)}–${rupees(values?.budgetMaxPaise)}`, 2],
              ] as const).map(([label, detail, editStep]) => (
                <li key={label} className="flex items-start justify-between gap-4 py-3">
                  <dl className="min-w-0"><dt className="type-label text-ink">{label}</dt><dd className="mt-1 break-words type-body-sm text-ink-secondary">{detail}</dd></dl>
                  <Button variant="ghost" size="sm" onClick={() => setStep(editStep)}>Edit<span className="sr-only"> {label.toLowerCase()}</span></Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" onClick={() => setStep((current) => Math.max(0, current - 1))} disabled={step === 0 || saving}><ArrowLeft aria-hidden /> Back</Button>
        {!isLive && <Button variant="outline" className="ml-auto" disabled={saving || !online} onClick={() => void saveDraft()}><FloppyDisk aria-hidden /> Save draft</Button>}
        {step < STEPS.length - 1
          ? <Button className={isLive ? "ml-auto" : undefined} onClick={() => void next()}>Next <ArrowRight aria-hidden /></Button>
          : <Button className={isLive ? "ml-auto" : undefined} disabled={saving || !online} onClick={() => void publish()}>{isLive ? "Save changes" : "Publish gig"}</Button>}
        <span className="w-full text-right type-caption text-ink-secondary" aria-live="polite">{!online ? "You're offline. Your answers stay on this page. Reconnect to save or publish." : saving ? "Saving draft…" : savedLabel}</span>
      </div>
    </div>
  );
}

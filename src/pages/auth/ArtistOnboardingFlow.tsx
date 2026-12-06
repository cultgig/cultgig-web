import { useEffect, useState, type FocusEvent, type MouseEvent, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, CheckCircle } from "@phosphor-icons/react";
import { LabeledCheckboxGroup } from "@/components/artist/editors";
import { Button } from "@/components/ui/button";
import { MediaUploader } from "@/components/shared/MediaUploader";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Field, StepProgress, UserAvatar } from "@/components/shared/primitives";
import { categoryLabel, creativeCategories, indianCities } from "@/data/categories";
import {
  ONBOARDING_CATEGORY_FOLLOW_UPS,
  ONBOARDING_CATEGORIES,
  ONBOARDING_CORE_QUESTIONS,
  ONBOARDING_QUESTION_OPTIONS,
  ONBOARDING_TATTOO_HYGIENE,
  getOnboardingQuestionPages,
  isOnboardingQuestionAnswered,
  isOutsideTypicalPriceBand,
  onboardingOptionLabel,
  type OnboardingCategory,
  type OnboardingQuestionDefinition,
} from "@/domain/onboardingQuestions";
import { toUserMessage } from "@/domain/errors";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link, Navigate, safeNextPath, useRouter } from "@/lib/router";
import type { OnboardingProgress, OnboardingService } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import { toast } from "sonner";

const STEPS = [
  "Role",
  "Basics",
  "Quick questions",
  "Photo & cover",
  "Profile",
  "Services",
  "Availability",
  "Terms & review",
];

const DEFAULT_WEEKLY = Array.from({ length: 7 }, (_, day) => ({ day, available: day < 5 }));

function optionLabel(value: string): string {
  return onboardingOptionLabel(value);
}

function firstIncompleteQuestionPage(answers: Record<string, unknown>, category: OnboardingCategory): number {
  const pages = getOnboardingQuestionPages(category);
  const firstIncomplete = pages.findIndex((questions) => questions.some((question) => (
    !isOnboardingQuestionAnswered(question, answers[question.key])
  )));
  if (firstIncomplete >= 0) return firstIncomplete;
  return category === "tattoo-artists"
    && ONBOARDING_TATTOO_HYGIENE.some(({ key }) => answers[key] !== true)
    ? 2
    : 2;
}

function questionError(question: OnboardingQuestionDefinition, answer: unknown): string {
  if (question.kind === "multi" && Array.isArray(answer) && question.maxSelections && answer.length > question.maxSelections) {
    return `Choose no more than ${question.maxSelections} options.`;
  }
  if (question.kind === "text") return `Use ${question.minLength}–${question.maxLength} characters of plain text.`;
  return question.kind === "multi" ? "Choose at least one option." : "Choose an option.";
}

function validSocialUrl(value: string, allowedHosts?: readonly string[]): boolean {
  if (!value.trim()) return true;
  try {
    const url = new URL(value.trim());
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    if (url.protocol !== "https:" || url.username || url.password) return false;
    if (allowedHosts) return allowedHosts.includes(hostname);
    return !hostname.includes(":")
      && !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)
      && hostname !== "localhost"
      && ![".localhost", ".local", ".internal", ".test", ".invalid", ".example"].some((suffix) => hostname.endsWith(suffix));
  } catch {
    return false;
  }
}

function emptyProgress(displayName: string): OnboardingProgress {
  return {
    step: 2,
    completedSteps: [1],
    profile: {
      displayName,
      primaryCategory: "",
      city: "",
      state: "",
      quickAnswers: {},
      avatar: { publicId: "", url: "" },
      cover: { publicId: "", url: "" },
      tagline: "",
      bio: "",
      languages: [],
      experienceYears: 0,
      socials: { instagram: "", youtube: "", website: "" },
    },
    services: [],
    availability: { weekly: DEFAULT_WEEKLY, leadTimeDays: 0, maxBookingsPerDay: 1 },
    consents: {
      termsAccepted: false,
      privacyAccepted: false,
      artistAgreementAccepted: false,
      adultConfirmed: false,
    },
    completedAt: null,
    missing: [],
  };
}

function multiAnswer(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function singleAnswer(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function ArtistOnboardingFlow() {
  usePageMeta("Set up your artist profile");
  const { viewer, backend, run } = useMarketplace();
  const { navigate, query } = useRouter();
  const [progress, setProgress] = useState<OnboardingProgress | null>(null);
  const [profile, setProfile] = useState<OnboardingProgress["profile"]>(() => emptyProgress("").profile);
  const [services, setServices] = useState<OnboardingService[]>([]);
  const [availability, setAvailability] = useState<OnboardingProgress["availability"]>({
    weekly: DEFAULT_WEEKLY,
    leadTimeDays: 0,
    maxBookingsPerDay: 1,
  });
  const [step, setStep] = useState(2);
  const [quickPage, setQuickPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saved, setSaved] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [errorsState, setErrorsState] = useState<Record<string, string>>({});
  const [finishAttempted, setFinishAttempted] = useState(false);
  const [completion, setCompletion] = useState<{
    published: boolean;
    missing: { item: string; screen: string }[];
  } | null>(null);
  const [serviceTitle, setServiceTitle] = useState("");
  const [serviceDescription, setServiceDescription] = useState("");
  const [servicePrice, setServicePrice] = useState("");
  const [serviceUnit, setServiceUnit] = useState<OnboardingService["unit"]>("per_event");

  useEffect(() => {
    let active = true;
    void run((api) => api.market.getOnboarding()).then((result) => {
      if (!active) return;
      if (!result) {
        setLoadError(true);
        setLoading(false);
        return;
      }
      setProgress(result);
      setProfile(result.profile);
      if (ONBOARDING_CATEGORIES.includes(result.profile.primaryCategory as OnboardingCategory)) {
        setQuickPage(firstIncompleteQuestionPage(
          result.profile.quickAnswers,
          result.profile.primaryCategory as OnboardingCategory,
        ));
      }
      setServices(result.services.map((service) => ({
        ...service,
        id: service.id ?? service._id,
      })));
      setAvailability(result.availability);
      const requestedStep = Number(new URLSearchParams(window.location.search).get("step"));
      setStep(
        new URLSearchParams(window.location.search).has("edit")
        && Number.isInteger(requestedStep)
        && requestedStep >= 2
        && requestedStep <= 8
          ? requestedStep
          : result.step,
      );
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [run]);

  if (!viewer) return null;
  if (viewer.onboarding.artist === "complete" && !query.get("edit") && !finishAttempted) {
    return <Navigate to={safeNextPath(query.get("next"), "/artist/dashboard")} />;
  }

  const setProfileField = <K extends keyof OnboardingProgress["profile"]>(
    key: K,
    value: OnboardingProgress["profile"][K],
  ) => {
    setProfile((current) => ({ ...current, [key]: value }));
    setSaved(false);
    setCompletion(null);
  };

  const setAnswer = (key: string, value: unknown) => {
    setProfile((current) => ({
      ...current,
      quickAnswers: { ...current.quickAnswers, [key]: value },
    }));
    setErrorsState((current) => ({ ...current, [key]: "" }));
    setSaved(false);
  };

  const validateStep = (forStep: number): Record<string, string> => {
    const errors: Record<string, string> = {};
    if (forStep === 2) {
      if (!profile.displayName.trim()) errors.displayName = "Enter the name clients will see.";
      if (!ONBOARDING_CATEGORIES.includes(profile.primaryCategory as (typeof ONBOARDING_CATEGORIES)[number])) errors.primaryCategory = "Choose a category.";
      if (!profile.city.trim()) errors.city = "Add your city.";
      if (!profile.state.trim()) errors.state = "Add your state.";
    }
    if (forStep === 3) {
      const category = ONBOARDING_CATEGORIES.includes(profile.primaryCategory as OnboardingCategory)
        ? profile.primaryCategory as OnboardingCategory
        : ONBOARDING_CATEGORIES[0];
      const questions = getOnboardingQuestionPages(category)[quickPage] ?? [];
      for (const question of questions) {
        const answer = profile.quickAnswers[question.key];
        if (!isOnboardingQuestionAnswered(question, answer)) {
          errors[question.key] = questionError(question, answer);
        }
      }
      if (quickPage === 2 && category === "tattoo-artists") {
        for (const { key } of ONBOARDING_TATTOO_HYGIENE) {
          if (profile.quickAnswers[key] !== true) errors[key] = "Confirm this hygiene requirement.";
        }
      }
    }
    if (forStep === 4 && !profile.avatar.url) errors.avatar = "Add a profile photo.";
    if (forStep === 5) {
      if (!profile.tagline.trim()) errors.tagline = "Add a short tagline.";
      if (!profile.bio.trim()) errors.bio = "Tell clients about your work.";
      if (profile.languages.length === 0) errors.languages = "Choose at least one language.";
      if (!Number.isInteger(profile.experienceYears) || profile.experienceYears < 0 || profile.experienceYears > 80) {
        errors.experienceYears = "Enter a whole number from 0 to 80.";
      }
      if (!validSocialUrl(profile.socials.instagram, ["instagram.com", "www.instagram.com"])) errors.instagram = "Use an Instagram URL.";
      if (!validSocialUrl(profile.socials.youtube, ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"])) errors.youtube = "Use a YouTube URL.";
      if (!validSocialUrl(profile.socials.website)) errors.website = "Use a secure public website URL.";
    }
    if (forStep === 6) {
      if (services.length === 0) errors.services = "Add at least one priced service.";
      if (services.some((service) => !service.title.trim() || !Number.isInteger(service.basePricePaise) || service.basePricePaise < 0)) {
        errors.services = "Each service needs a name and a valid price.";
      }
    }
    if (forStep === 7) {
      if (availability.weekly.length !== 7 || new Set(availability.weekly.map((day) => day.day)).size !== 7) {
        errors.weekly = "Choose availability for all seven days.";
      }
      if (!Number.isInteger(availability.leadTimeDays) || availability.leadTimeDays < 0) errors.leadTimeDays = "Enter a valid lead time.";
      if (!Number.isInteger(availability.maxBookingsPerDay) || availability.maxBookingsPerDay < 1) errors.maxBookingsPerDay = "Allow at least one booking per day.";
    }
    if (forStep === 8) {
      if (!progress?.consents.termsAccepted) errors.termsAccepted = "Accept the terms to continue.";
      if (!progress?.consents.privacyAccepted) errors.privacyAccepted = "Accept the privacy notice to continue.";
      if (!progress?.consents.artistAgreementAccepted) errors.artistAgreementAccepted = "Accept the Artist Agreement to continue.";
      if (!progress?.consents.adultConfirmed) errors.adultConfirmed = "Confirm that you are 18 or older to continue.";
    }
    return errors;
  };

  const stepErrors = validateStep(step);
  const isStepValid = Object.keys(stepErrors).length === 0;
  // An error goes as soon as its value is fixed. Waiting for blur moved the "Next" button
  // while it was being pressed, and the click was lost.
  // "services" can also report the package being typed, which is not part of the step yet.
  const errors = Object.fromEntries(
    Object.entries(errorsState).filter(([key]) => key === "services" || stepErrors[key]),
  );

  const dataForStep = (forStep: number, partial = false): Record<string, unknown> => {
    if (forStep === 2) {
      return {
        displayName: profile.displayName,
        primaryCategory: profile.primaryCategory,
        city: profile.city,
        state: profile.state,
      };
    }
    if (forStep === 3) return profile.quickAnswers;
    if (forStep === 4) {
      return {
        avatar: { ...profile.avatar, bytes: profile.avatar.bytes ?? 0 },
        ...(profile.cover.url ? { cover: { ...profile.cover, bytes: profile.cover.bytes ?? 0 } } : {}),
      };
    }
    if (forStep === 5) {
      const data: Record<string, unknown> = {
        tagline: profile.tagline,
        bio: profile.bio,
        languages: profile.languages,
        experienceYears: profile.experienceYears,
        socials: profile.socials,
      };
      if (partial) {
        if (!profile.tagline.trim()) delete data.tagline;
        if (!profile.bio.trim()) delete data.bio;
        if (profile.languages.length === 0) delete data.languages;
        if (!Number.isInteger(profile.experienceYears) || profile.experienceYears < 0 || profile.experienceYears > 80) {
          delete data.experienceYears;
        }
        const validSocials = {
          ...(validSocialUrl(profile.socials.instagram, ["instagram.com", "www.instagram.com"])
            ? { instagram: profile.socials.instagram } : {}),
          ...(validSocialUrl(profile.socials.youtube, ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"])
            ? { youtube: profile.socials.youtube } : {}),
          ...(validSocialUrl(profile.socials.website) ? { website: profile.socials.website } : {}),
        };
        if (Object.keys(validSocials).length > 0) data.socials = validSocials;
        else delete data.socials;
      }
      return data;
    }
    if (forStep === 6) {
      return {
        services: services.map(({ _id, id, isActive: _isActive, minHours, durationMinutes, ...service }) => ({
          ...service,
          ...(typeof minHours === "number" ? { minHours } : {}),
          ...(typeof durationMinutes === "number" ? { durationMinutes } : {}),
          ...(id || _id ? { id: id ?? _id } : {}),
        })),
      };
    }
    if (forStep === 7) return availability;
    return {
      termsAccepted: progress?.consents.termsAccepted === true,
      privacyAccepted: progress?.consents.privacyAccepted === true,
      artistAgreementAccepted: progress?.consents.artistAgreementAccepted === true,
      adultConfirmed: progress?.consents.adultConfirmed === true,
    };
  };

  const acceptProgress = (result: OnboardingProgress) => {
    setProgress(result);
    setProfile(result.profile);
    setServices(result.services.map((service) => ({
      ...service,
      id: service.id ?? service._id,
    })));
    setAvailability(result.availability);
  };

  const persistStep = async (forStep: number, partial = false): Promise<boolean> => {
    const result = await run(
      (api) => api.market.saveOnboardingStep(forStep, dataForStep(forStep, partial)),
      { silent: false },
    );
    if (!result) return false;
    acceptProgress(result);
    setSaved(true);
    return true;
  };

  const persistQuickPage = async (page: number): Promise<boolean> => {
    const category = ONBOARDING_CATEGORIES.includes(profile.primaryCategory as OnboardingCategory)
      ? profile.primaryCategory as OnboardingCategory
      : ONBOARDING_CATEGORIES[0];
    const questions = getOnboardingQuestionPages(category)[page] ?? [];
    const keys = [
      ...questions.map((question) => question.key),
      ...(page === 2 && category === "tattoo-artists"
        ? ONBOARDING_TATTOO_HYGIENE.map(({ key }) => key)
        : []),
    ];
    const data = Object.fromEntries(keys.flatMap((key) => (
      profile.quickAnswers[key] === undefined ? [] : [[key, profile.quickAnswers[key]]]
    )));
    if (Object.keys(data).length === 0) return true;
    const result = await run(
      (api) => api.market.saveOnboardingStep(3, data),
      { silent: false },
    );
    if (!result) return false;
    acceptProgress(result);
    setSaved(true);
    return true;
  };

  const advanceQuickPage = async () => {
    setShowErrors(true);
    const validationErrors = validateStep(3);
    setErrorsState(validationErrors);
    if (Object.keys(validationErrors).length > 0) return;
    setBusy(true);
    try {
      if (!await persistQuickPage(quickPage)) return;
      setShowErrors(false);
      setErrorsState({});
      if (quickPage < 2) {
        setQuickPage((current) => current + 1);
      } else {
        setStep(4);
      }
      window.scrollTo({ top: 0 });
    } finally {
      setBusy(false);
    }
  };

  const goNext = async () => {
    if (step === 3) {
      await advanceQuickPage();
      return;
    }
    setShowErrors(true);
    const errors = validateStep(step);
    setErrorsState(errors);
    if (Object.keys(errors).length > 0) return;
    setBusy(true);
    try {
      if (step < 8) {
        if (await persistStep(step)) {
          setShowErrors(false);
          setStep((current) => Math.min(8, current + 1));
          window.scrollTo({ top: 0 });
        }
        return;
      }
      if (!await persistStep(8)) return;
      setFinishAttempted(true);
      const result = await run((api) => api.market.completeOnboarding());
      if (!result) return;
      setCompletion({ published: result.published, missing: result.missing });
      if (result.published) {
        toast.success("Your artist profile is live.");
        navigate(safeNextPath(query.get("next"), "/artist/dashboard"), { replace: true });
      }
    } finally {
      setBusy(false);
    }
  };

  const saveLater = async (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    if (step === 3) {
      setBusy(true);
      try {
        if (await persistQuickPage(quickPage)) {
          navigate(safeNextPath(query.get("next"), "/artist/dashboard"));
        }
      } finally {
        setBusy(false);
      }
      return;
    }
    setShowErrors(true);
    const validationErrors = validateStep(step);
    setErrorsState(validationErrors);
    if (Object.keys(validationErrors).length > 0) return;
    setBusy(true);
    try {
      if (await persistStep(step)) {
        navigate(safeNextPath(query.get("next"), "/artist/dashboard"));
      }
    } finally {
      setBusy(false);
    }
  };

  const goBack = () => {
    if (step === 3 && quickPage > 0) {
      setQuickPage((current) => current - 1);
      setShowErrors(false);
      setSaved(false);
      return;
    }
    if (step === 2) {
      navigate("/onboarding");
      return;
    }
    setStep((current) => Math.max(2, current - 1));
    setShowErrors(false);
    setSaved(false);
  };

  const validateOnBlur = (forStep: number, autosave = false) => {
    const validationErrors = validateStep(forStep);
    setErrorsState(validationErrors);
    setShowErrors(true);
    if (forStep === 5 && autosave) void persistStep(forStep, true);
  };

  const validateQuestionGroupOnBlur = (event: FocusEvent<HTMLFieldSetElement>) => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
      validateOnBlur(3);
    }
  };

  const setCategory = (category: string) => {
    const currentCategory = ONBOARDING_CATEGORIES.includes(profile.primaryCategory as OnboardingCategory)
      ? profile.primaryCategory as OnboardingCategory
      : null;
    const followUpKeys = currentCategory
      ? [
        ...ONBOARDING_CATEGORY_FOLLOW_UPS[currentCategory].map((question) => question.key),
        ...(currentCategory === "tattoo-artists" ? ONBOARDING_TATTOO_HYGIENE.map(({ key }) => key) : []),
      ]
      : [];
    const hasFollowUpAnswers = followUpKeys.some((key) => profile.quickAnswers[key] !== undefined);
    if (category !== profile.primaryCategory && hasFollowUpAnswers) {
      if (!window.confirm("Changing your category clears category-specific answers. Continue?")) return;
      const commonAnswers = Object.fromEntries(
        ONBOARDING_CORE_QUESTIONS.map((question) => [question.key, profile.quickAnswers[question.key]])
          .filter(([, answer]) => answer !== undefined),
      );
      setProfile((current) => ({ ...current, primaryCategory: category, quickAnswers: commonAnswers }));
    } else {
      setProfile((current) => ({ ...current, primaryCategory: category }));
    }
    if (ONBOARDING_CATEGORIES.includes(category as OnboardingCategory)) {
      const answers = category !== profile.primaryCategory
        ? Object.fromEntries(
          ONBOARDING_CORE_QUESTIONS.map((question) => [question.key, profile.quickAnswers[question.key]])
            .filter(([, answer]) => answer !== undefined),
        )
        : profile.quickAnswers;
      setQuickPage(firstIncompleteQuestionPage(answers, category as OnboardingCategory));
    }
    setSaved(false);
    setCompletion(null);
  };

  const addService = () => {
    const title = serviceTitle.trim();
    const amount = Number(servicePrice);
    if (!title || !Number.isFinite(amount) || amount < 0 || !Number.isInteger(Math.round(amount * 100))) {
      setErrorsState((current) => ({ ...current, services: "Enter a service name and a valid price." }));
      setShowErrors(true);
      return;
    }
    setServices((current) => [...current, {
      title,
      category: profile.primaryCategory,
      description: serviceDescription.trim(),
      basePricePaise: Math.round(amount * 100),
      unit: serviceUnit,
      inclusions: [],
      addOns: [],
      travelFeePaise: 0,
      isActive: true,
    }]);
    setServiceTitle("");
    setServiceDescription("");
    setServicePrice("");
    setErrorsState((current) => ({ ...current, services: "" }));
    setSaved(false);
  };

  const renderQuickQuestion = (question: OnboardingQuestionDefinition) => {
    const error = showErrors ? stepErrors[question.key] : undefined;
    const id = `ob-answer-${question.key}`;
    if (question.kind === "text") {
      return (
        <Field key={question.key} id={id} label={question.label} required error={error} hint={`Use ${question.minLength}–${question.maxLength} characters of plain text.`}>
          <Textarea
            id={id}
            rows={3}
            maxLength={question.maxLength}
            value={singleAnswer(profile.quickAnswers[question.key])}
            onChange={(event) => setAnswer(question.key, event.target.value)}
            onBlur={() => validateOnBlur(3)}
          />
        </Field>
      );
    }

    if (question.kind === "multi") {
      const selected = multiAnswer(profile.quickAnswers[question.key]);
      return (
        <fieldset key={question.key} className="space-y-2" aria-describedby={error ? `${id}-error` : undefined} onBlur={validateQuestionGroupOnBlur}>
          <legend className="type-label text-ink">{question.label}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {question.options.map((value) => {
              const checked = selected.includes(value);
              const disabled = !checked
                && question.maxSelections !== undefined
                && selected.length >= question.maxSelections;
              const optionId = `${id}-${value}`;
              return (
                <Label
                  key={value}
                  htmlFor={optionId}
                  className={`flex min-h-12 cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring items-center gap-3 rounded-xl border px-3 py-2.5 type-body-sm ${checked ? "border-line-selected bg-brand-subtle text-ink" : "border-line bg-surface text-ink-secondary hover:bg-surface-low"} ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
                >
                  <Checkbox
                    id={optionId}
                    checked={checked}
                    disabled={disabled}
                    onCheckedChange={(checkedValue) => setAnswer(
                      question.key,
                      checkedValue === true
                        ? [...selected, value]
                        : selected.filter((item) => item !== value),
                    )}
                  />
                  <span>{optionLabel(value)}</span>
                </Label>
              );
            })}
          </div>
          {error && <p id={`${id}-error`} role="alert" className="type-caption text-status-error">{error}</p>}
        </fieldset>
      );
    }

    return (
      <fieldset key={question.key} className="space-y-2" aria-describedby={error ? `${id}-error` : undefined} onBlur={validateQuestionGroupOnBlur}>
        <legend className="type-label text-ink">{question.label}</legend>
        <RadioGroup
          value={singleAnswer(profile.quickAnswers[question.key])}
          onValueChange={(value) => setAnswer(question.key, value)}
          aria-label={question.label}
          aria-invalid={Boolean(error)}
          className="grid gap-2 sm:grid-cols-2"
        >
          {question.options.map((value) => {
            const optionId = `${id}-${value}`;
            const checked = singleAnswer(profile.quickAnswers[question.key]) === value;
            return (
              <Label
                key={value}
                htmlFor={optionId}
                className={`flex min-h-12 cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring items-center gap-3 rounded-xl border px-3 py-2.5 type-body-sm ${checked ? "border-line-selected bg-brand-subtle text-ink" : "border-line bg-surface text-ink-secondary hover:bg-surface-low"}`}
              >
                <RadioGroupItem id={optionId} value={value} />
                <span>{optionLabel(value)}</span>
              </Label>
            );
          })}
        </RadioGroup>
        {error && <p id={`${id}-error`} role="alert" className="type-caption text-status-error">{error}</p>}
      </fieldset>
    );
  };

  const questionCategory = ONBOARDING_CATEGORIES.includes(profile.primaryCategory as OnboardingCategory)
    ? profile.primaryCategory as OnboardingCategory
    : ONBOARDING_CATEGORIES[0];
  const questionPages = getOnboardingQuestionPages(questionCategory);

  if (loading) {
    return <OnboardingFrame title="Set up your artist profile"><p role="status">Loading your saved progress…</p></OnboardingFrame>;
  }
  if (loadError || !progress) {
    return (
      <OnboardingFrame title="Set up your artist profile">
        <p role="alert" className="type-body text-status-error">We couldn’t load your saved onboarding progress.</p>
        <Button className="min-h-11" onClick={() => window.location.reload()}>Try again</Button>
      </OnboardingFrame>
    );
  }

  return (
    <OnboardingFrame title="Set up your artist profile" description="Your progress is saved to your account, so you can continue on any device.">
      <div className="space-y-2">
        <StepProgress steps={STEPS} current={step - 1} />
      </div>
      <section className="space-y-5 rounded-2xl border border-line bg-surface p-5 shadow-xs sm:p-7" aria-labelledby="artist-onboarding-heading">
        {step === 2 && (
          <>
            <header className="space-y-1">
              <h2 id="artist-onboarding-heading" className="type-h2 text-ink-strong">Start with your basics</h2>
              <p className="type-body-sm text-ink-secondary">Tell us what clients should call you and where you are based.</p>
            </header>
            <Field id="ob-basics-name" label="Artist or team name" required error={showErrors ? errors.displayName : undefined}>
              <Input id="ob-basics-name" value={profile.displayName} maxLength={120} autoComplete="organization" onChange={(event) => setProfileField("displayName", event.target.value)} onBlur={() => validateOnBlur(2)} />
            </Field>
            <Field id="ob-basics-category" label="Primary category" required error={showErrors ? errors.primaryCategory : undefined}>
              <Select value={profile.primaryCategory || undefined} onValueChange={setCategory}>
                <SelectTrigger id="ob-basics-category" className="min-h-11" onBlur={() => validateOnBlur(2)}><SelectValue placeholder="Choose your category" /></SelectTrigger>
                <SelectContent>
                  {creativeCategories.map((category) => <SelectItem key={category.slug} value={category.slug}>{category.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="ob-basics-city" label="City" required error={showErrors ? errors.city : undefined}>
                <Input id="ob-basics-city" list="ob-cities" value={profile.city} maxLength={80} autoComplete="address-level2" onChange={(event) => setProfileField("city", event.target.value)} onBlur={() => validateOnBlur(2)} />
                <datalist id="ob-cities">{indianCities.map((city) => <option key={city} value={city} />)}</datalist>
              </Field>
              <Field id="ob-basics-state" label="State" required error={showErrors ? errors.state : undefined}>
                <Input id="ob-basics-state" value={profile.state} maxLength={80} autoComplete="address-level1" onChange={(event) => setProfileField("state", event.target.value)} onBlur={() => validateOnBlur(2)} />
              </Field>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <header className="space-y-1">
              <h2 id="artist-onboarding-heading" className="type-h2 text-ink-strong">A few quick questions</h2>
              <p className="type-body-sm text-ink-secondary">Your answers help clients understand how you work. Choose the options that fit best.</p>
            </header>
            <p className="type-caption text-ink-secondary">
              Questions {quickPage + 1} of 3 · {quickPage < 2 ? `Core questions ${quickPage * 4 + 1}–${quickPage * 4 + questionPages[quickPage].length}` : `For ${categoryLabel(profile.primaryCategory)}`}
            </p>
            <div className="space-y-5">
              {questionPages[quickPage].map(renderQuickQuestion)}
            </div>
            {quickPage === 2 && profile.primaryCategory === "tattoo-artists" && (
              <fieldset className="space-y-3 rounded-xl border border-line p-4" onBlur={validateQuestionGroupOnBlur}>
                <legend className="type-label text-ink">Tattoo hygiene and age requirements</legend>
                {ONBOARDING_TATTOO_HYGIENE.map(({ key, label }) => (
                  <div key={key} className="space-y-1">
                    <Label htmlFor={`ob-${key}`} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-ink">
                      <Checkbox
                        id={`ob-${key}`}
                        checked={profile.quickAnswers[key] === true}
                        onCheckedChange={(checked) => setAnswer(key, checked === true)}
                      />
                      <span>{label}</span>
                    </Label>
                    {showErrors && stepErrors[key] && <p role="alert" className="type-caption text-status-error">{stepErrors[key]}</p>}
                  </div>
                ))}
              </fieldset>
            )}
          </>
        )}

        {step === 4 && (
          <>
            <header className="space-y-1">
              <h2 id="artist-onboarding-heading" className="type-h2 text-ink-strong">Add your photos</h2>
              <p className="type-body-sm text-ink-secondary">A profile photo is required. A cover photo is optional and can be changed later.</p>
            </header>
            <div className="grid gap-6 sm:grid-cols-2">
              <div className="space-y-3">
                <UserAvatar name={profile.displayName || "Artist"} src={profile.avatar.url} className="size-24" />
                <MediaUploader
                  purpose="avatar"
                  currentCount={profile.avatar.publicId ? 1 : 0}
                  disabled={mediaBusy}
                  onBusyChange={setMediaBusy}
                  onUploaded={(image) => {
                    setProfile((current) => ({
                      ...current,
                      avatar: { publicId: image.publicId, url: image.url, bytes: image.bytes },
                    }));
                    setSaved(false);
                  }}
                />
                {!profile.avatar.url && <p role="alert" className="type-caption text-status-error">Add a profile photo to continue.</p>}
              </div>
              <div className="space-y-3">
                {profile.cover.url ? <img src={profile.cover.url} alt="Cover preview" width={640} height={360} className="aspect-[16/9] w-full rounded-xl object-cover" /> : <div className="aspect-[16/9] rounded-xl border border-dashed border-line bg-surface-low" />}
                <MediaUploader
                  purpose="cover"
                  currentCount={profile.cover.publicId ? 1 : 0}
                  disabled={mediaBusy}
                  onBusyChange={setMediaBusy}
                  onUploaded={(image) => {
                    setProfile((current) => ({
                      ...current,
                      cover: { publicId: image.publicId, url: image.url, bytes: image.bytes },
                    }));
                    setSaved(false);
                  }}
                />
              </div>
            </div>
            <p className="type-caption text-ink-secondary">Profile photos can be up to 5 MB; cover photos can be up to 8 MB (JPG, PNG or WebP).</p>
          </>
        )}

        {step === 5 && (
          <>
            <header className="space-y-1">
              <h2 id="artist-onboarding-heading" className="type-h2 text-ink-strong">Tell clients about your work</h2>
              <p className="type-body-sm text-ink-secondary">Share your style, experience and the languages you work in.</p>
            </header>
            <Field id="ob-tagline" label="Tagline" required error={showErrors ? errors.tagline : undefined}>
              <Input id="ob-tagline" maxLength={90} value={profile.tagline} onChange={(event) => setProfileField("tagline", event.target.value)} onBlur={() => validateOnBlur(5, true)} placeholder="A short line about your work" />
            </Field>
            <Field id="ob-bio" label="Profile bio" required error={showErrors ? errors.bio : undefined} hint="At least 80 characters are required to publish.">
              <Textarea id="ob-bio" rows={6} maxLength={1_500} value={profile.bio} onChange={(event) => setProfileField("bio", event.target.value)} onBlur={() => validateOnBlur(5, true)} />
              <p className="text-right type-caption text-ink-secondary">{profile.bio.length}/1,500</p>
            </Field>
            <div className="space-y-1">
              <LabeledCheckboxGroup
                legend="Languages"
                options={ONBOARDING_QUESTION_OPTIONS.languages.map((language) => ({ value: language, label: language }))}
                value={profile.languages}
                onChange={(languages) => {
                  setProfileField("languages", languages);
                  setShowErrors(true);
                }}
              />
              {showErrors && errors.languages && <p role="alert" className="type-caption text-status-error">{errors.languages}</p>}
            </div>
            <Field id="ob-experience" label="Years of experience" required error={showErrors ? errors.experienceYears : undefined}>
              <Input id="ob-experience" type="number" min={0} max={80} step={1} value={profile.experienceYears} onChange={(event) => setProfileField("experienceYears", Number(event.target.value))} onBlur={() => validateOnBlur(5)} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
                <Field id="ob-instagram" label="Instagram URL" error={showErrors ? errors.instagram : undefined}>
                  <Input id="ob-instagram" type="url" maxLength={200} value={profile.socials.instagram} onChange={(event) => {
                    setProfile((current) => ({ ...current, socials: { ...current.socials, instagram: event.target.value } }));
                    setSaved(false);
                  }} onBlur={() => validateOnBlur(5)} />
              </Field>
                <Field id="ob-youtube" label="YouTube URL" error={showErrors ? errors.youtube : undefined}>
                  <Input id="ob-youtube" type="url" maxLength={200} value={profile.socials.youtube} onChange={(event) => {
                    setProfile((current) => ({ ...current, socials: { ...current.socials, youtube: event.target.value } }));
                    setSaved(false);
                  }} onBlur={() => validateOnBlur(5)} />
              </Field>
                <Field id="ob-website" label="Website" className="sm:col-span-2" error={showErrors ? errors.website : undefined}>
                  <Input id="ob-website" type="url" maxLength={200} value={profile.socials.website} onChange={(event) => {
                    setProfile((current) => ({ ...current, socials: { ...current.socials, website: event.target.value } }));
                    setSaved(false);
                  }} onBlur={() => validateOnBlur(5)} />
              </Field>
            </div>
          </>
        )}

        {step === 6 && (
          <>
            <header className="space-y-1">
              <h2 id="artist-onboarding-heading" className="type-h2 text-ink-strong">Add your services</h2>
              <p className="type-body-sm text-ink-secondary">List at least one service with a price. You can add more or edit these later.</p>
            </header>
            {services.length > 0 && (
              <ul className="space-y-2">
                {services.map((service, index) => (
                  <li key={service.id ?? service._id ?? `${service.title}-${index}`} className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-line p-3">
                    <div className="min-w-0">
                      <p className="truncate type-label text-ink">{service.title}</p>
                      <p className="type-caption text-ink-secondary">₹{(service.basePricePaise / 100).toLocaleString("en-IN")} · {optionLabel(service.unit)}</p>
                    </div>
                    <Button type="button" variant="ghost" className="min-h-11 shrink-0" onClick={() => setServices((current) => current.filter((_, itemIndex) => itemIndex !== index))}>Remove</Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="space-y-4 rounded-xl border border-line p-4">
              <Field id="ob-service-title" label="Service name">
                <Input id="ob-service-title" maxLength={120} value={serviceTitle} onChange={(event) => setServiceTitle(event.target.value)} onBlur={() => validateOnBlur(6)} placeholder="e.g. Full-day event photography" />
              </Field>
              <Field id="ob-service-description" label="Description">
                <Textarea id="ob-service-description" rows={3} maxLength={2_000} value={serviceDescription} onChange={(event) => setServiceDescription(event.target.value)} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="ob-service-price" label="Price (INR)">
                  <Input id="ob-service-price" type="number" min={0} step="0.01" value={servicePrice} onChange={(event) => setServicePrice(event.target.value)} onBlur={() => validateOnBlur(6)} />
                  {serviceUnit === "per_event"
                    && servicePrice !== ""
                    && Number.isFinite(Number(servicePrice))
                    && isOutsideTypicalPriceBand(Math.round(Number(servicePrice) * 100), profile.quickAnswers.typicalPriceBand)
                    && <p role="status" className="type-caption text-status-warning">This per-event price is outside your typical band ({optionLabel(singleAnswer(profile.quickAnswers.typicalPriceBand))}). You can still continue.</p>}
                </Field>
                <Field id="ob-service-unit" label="Price applies">
                  <Select value={serviceUnit} onValueChange={(value) => setServiceUnit(value as OnboardingService["unit"])}>
                    <SelectTrigger id="ob-service-unit" className="min-h-11"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="per_event">Per event</SelectItem>
                      <SelectItem value="per_hour">Per hour</SelectItem>
                      <SelectItem value="per_day">Per day</SelectItem>
                      <SelectItem value="per_piece">Per piece</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <Button type="button" variant="outline" className="min-h-11" onClick={addService}>Add service</Button>
            </div>
            {showErrors && errors.services && <p role="alert" className="type-caption text-status-error">{errors.services}</p>}
          </>
        )}

        {step === 7 && (
          <>
            <header className="space-y-1">
              <h2 id="artist-onboarding-heading" className="type-h2 text-ink-strong">Set your availability basics</h2>
              <p className="type-body-sm text-ink-secondary">Choose the days you usually take bookings. You can block specific dates later.</p>
            </header>
            <fieldset className="space-y-2">
              <legend className="type-label text-ink">Days you are available</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((dayName, day) => {
                  const available = availability.weekly.find((item) => item.day === day)?.available ?? false;
                  return (
                    <label key={day} className="flex min-h-11 items-center gap-2 rounded-lg border border-line px-3 text-sm">
                      <input type="checkbox" checked={available} onChange={(event) => setAvailability((current) => ({
                        ...current,
                        weekly: current.weekly.map((item) => item.day === day ? { ...item, available: event.target.checked } : item),
                      }))} onBlur={() => validateOnBlur(7)} />
                      {dayName}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            {showErrors && errors.weekly && <p role="alert" className="type-caption text-status-error">{errors.weekly}</p>}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="ob-lead-time" label="Minimum notice (days)" required error={showErrors ? errors.leadTimeDays : undefined}>
                <Input id="ob-lead-time" type="number" min={0} max={365} step={1} value={availability.leadTimeDays} onChange={(event) => setAvailability((current) => ({ ...current, leadTimeDays: Number(event.target.value) }))} onBlur={() => validateOnBlur(7)} />
              </Field>
              <Field id="ob-bookings-per-day" label="Maximum bookings per day" required error={showErrors ? errors.maxBookingsPerDay : undefined}>
                <Input id="ob-bookings-per-day" type="number" min={1} max={100} step={1} value={availability.maxBookingsPerDay} onChange={(event) => setAvailability((current) => ({ ...current, maxBookingsPerDay: Number(event.target.value) }))} onBlur={() => validateOnBlur(7)} />
              </Field>
            </div>
          </>
        )}

        {step === 8 && (
          <>
            <header className="space-y-1">
              <h2 id="artist-onboarding-heading" className="type-h2 text-ink-strong">Review and finish</h2>
              <p className="type-body-sm text-ink-secondary">Your profile stays private as a draft until it meets the publishing requirements.</p>
            </header>
            <div className="space-y-2 rounded-xl border border-line p-4">
              <p className="type-h3 text-ink">{profile.displayName || "Your artist profile"}</p>
              <p className="type-body-sm text-ink-secondary">{categoryLabel(profile.primaryCategory)} · {profile.city}, {profile.state}</p>
              <ul className="space-y-1 type-body-sm">
                {[
                  [Boolean(profile.avatar.url), "Profile photo"],
                  [Boolean(profile.tagline), "Tagline"],
                  [profile.bio.trim().length >= 80, "Bio of at least 80 characters"],
                  [services.length > 0, `${services.length} service${services.length === 1 ? "" : "s"}`],
                  [progress.missing.some((item) => item.screen === "/artist/portfolio") === false, "Three active portfolio items"],
                ].map(([complete, label]) => (
                  <li key={String(label)} className="flex items-center gap-2">
                    <CheckCircle size={18} weight={complete ? "fill" : "regular"} className={complete ? "text-status-success" : "text-ink-muted"} aria-hidden />
                    <span>{label}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="space-y-3 rounded-xl border border-line p-4">
              <label className="flex min-h-11 items-start gap-3 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={progress.consents.termsAccepted && progress.consents.privacyAccepted && progress.consents.artistAgreementAccepted && progress.consents.adultConfirmed}
                  onChange={(event) => setProgress((current) => current ? {
                    ...current,
                    consents: {
                      termsAccepted: event.target.checked,
                      privacyAccepted: event.target.checked,
                      artistAgreementAccepted: event.target.checked,
                      adultConfirmed: event.target.checked,
                    },
                  } : current)}
                  onBlur={() => validateOnBlur(8)}
                  aria-describedby="artist-legal-consent-help"
                />
                <span>
                  I am 18 or above and accept the{" "}
                  <Link to="/terms" target="_blank" rel="noopener noreferrer" className="text-brand underline">Terms</Link>,{" "}
                  <Link to="/privacy" target="_blank" rel="noopener noreferrer" className="text-brand underline">Privacy Policy</Link> and{" "}
                  <Link to="/artist-agreement" target="_blank" rel="noopener noreferrer" className="text-brand underline">Artist Agreement</Link>.
                </span>
              </label>
              <p id="artist-legal-consent-help" className="type-caption text-ink-secondary">
                Read our <Link to="/eligibility" target="_blank" rel="noopener noreferrer" className="text-brand underline">18+ eligibility statement</Link> and{" "}
                <Link to="/contact" target="_blank" rel="noopener noreferrer" className="text-brand underline">contact details</Link>. These pages are drafts pending legal review.
              </p>
              {showErrors && Object.values(errors).map((error) => <p key={error} role="alert" className="type-caption text-status-error">{error}</p>)}
            </div>
            {completion && !completion.published && (
              <div className="space-y-2 rounded-xl border border-line bg-surface-low p-4" role="status">
                <p className="type-label text-ink">Setup complete. Your profile is still a draft.</p>
                <p className="type-body-sm text-ink-secondary">Complete these items before publishing:</p>
                <ul className="space-y-2">
                  {completion.missing.map((item) => (
                    <li key={item.item}>
                      <Link to={item.screen} className="text-sm text-brand underline">{item.item} — open the right screen</Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </section>

      <div className="sticky bottom-0 -mx-4 flex min-w-0 items-center gap-2 border-t border-line bg-surface-low/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0">
        <Button type="button" variant="ghost" className="min-h-11" onClick={goBack} disabled={busy || mediaBusy}>
          <ArrowLeft aria-hidden /> Back
        </Button>
        <span className="ml-auto min-w-0 text-xs text-status-success" aria-live="polite">{saved ? "Saved" : ""}</span>
        <Link
          to="/artist/dashboard"
          onClick={(event) => void saveLater(event)}
          aria-disabled={busy || mediaBusy}
          className={`min-h-11 content-center rounded-lg px-2 text-center text-sm text-ink-secondary underline ${busy || mediaBusy ? "pointer-events-none opacity-50" : ""}`}
        >
          Save and finish later
        </Link>
        <Button type="button" className="min-h-11" onClick={() => void goNext()} disabled={busy || mediaBusy || !isStepValid} loading={busy || mediaBusy}>
          {step === 8 ? "Complete setup" : "Next"} {step < 8 && <ArrowRight aria-hidden />}
        </Button>
      </div>
    </OnboardingFrame>
  );
}

function OnboardingFrame({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <main id="main-content" className="min-h-[calc(100dvh-var(--header-height))] bg-surface-low px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-2xl space-y-6">
        <div className="space-y-1">
          <h1 className="type-h1 text-ink-strong">{title}</h1>
          {description && <p className="type-body text-ink-secondary">{description}</p>}
        </div>
        {children}
      </div>
    </main>
  );
}

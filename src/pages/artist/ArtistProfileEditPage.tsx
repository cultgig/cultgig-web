import { useEffect, useMemo, useRef, useState } from "react";
import { UserCircle } from "@phosphor-icons/react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Field, PageHeader, SectionCard, UserAvatar } from "@/components/shared/primitives";
import { ErrorState, PageSkeleton } from "@/components/shared/states";
import { commonLanguages, creativeCategories } from "@/data/categories";
import { isValidArtistSlug } from "@/domain/artistSlug";
import { toUserMessage } from "@/domain/errors";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link } from "@/lib/router";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { ArtistProfile } from "@/types/marketplace";
import type { ArtistProfilePatch, SlugAvailability } from "@/services/backend/types";

type FormValues = ArtistProfilePatch & { slug: string };

function fromProfile(profile: ArtistProfile): FormValues {
  return {
    slug: profile.slug,
    displayName: profile.displayName,
    tagline: profile.tagline,
    primaryCategory: profile.primaryCategory,
    secondaryCategories: profile.secondaryCategories,
    city: profile.city,
    state: profile.state ?? "",
    travelCities: profile.travelCities,
    travelRadiusKm: profile.travelRadiusKm,
    workingMode: profile.workingMode,
    artistFormat: profile.artistFormat,
    experienceYears: profile.experienceYears,
    languages: profile.languages,
    bio: profile.bio,
    equipmentNotes: profile.equipmentNotes,
    avatarUrl: profile.avatarUrl,
    coverUrl: profile.coverUrl,
    socials: profile.socials ?? { instagram: "", youtube: "", website: "" },
  };
}

export default function ArtistProfileEditPage() {
  usePageMeta("Edit artist profile");
  const { myArtistProfile, backend, run, loading, loadError, refresh, pendingWrites } = useMarketplace();
  const [form, setForm] = useState<FormValues | null>(null);
  const [savedForm, setSavedForm] = useState<FormValues | null>(null);
  const [slugStatus, setSlugStatus] = useState<SlugAvailability | null>(null);
  const [slugChecking, setSlugChecking] = useState(false);
  const [validation, setValidation] = useState<Record<string, string>>({});
  const [tattooConfirmations, setTattooConfirmations] = useState<[boolean, boolean, boolean]>([false, false, false]);
  const [uploading, setUploading] = useState<"avatar" | "cover" | null>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const coverInput = useRef<HTMLInputElement>(null);

  const savedFromProfile = useMemo(() => myArtistProfile ? fromProfile(myArtistProfile) : null, [
    myArtistProfile?.id,
    myArtistProfile?.updatedAt,
  ]);
  useEffect(() => {
    if (savedFromProfile && (!form || JSON.stringify(form) === JSON.stringify(savedForm))) {
      setForm(savedFromProfile);
      setSavedForm(savedFromProfile);
      const alreadyConfirmed = Boolean(myArtistProfile?.tattooHygieneConfirmedAt);
      setTattooConfirmations([alreadyConfirmed, alreadyConfirmed, alreadyConfirmed]);
    }
  }, [savedFromProfile, myArtistProfile?.tattooHygieneConfirmedAt]);

  const dirty = Boolean(form && savedForm && JSON.stringify(form) !== JSON.stringify(savedForm));
  const publicUrl = myArtistProfile ? `/artists/${form?.slug || myArtistProfile.slug}` : "/artists";

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (!form) return;
    const slug = form.slug.trim().toLowerCase();
    if (!slug || !isValidArtistSlug(slug)) {
      setSlugStatus(null);
      setSlugChecking(false);
      return;
    }
    let active = true;
    setSlugChecking(true);
    const timer = window.setTimeout(() => {
      void backend.market.checkSlug(slug)
        .then((result) => {
          if (active) setSlugStatus(result);
        })
        .catch((error: unknown) => {
          if (active) {
            setSlugStatus(null);
            toast.error(toUserMessage(error, "Couldn't check that profile address."));
          }
        })
        .finally(() => {
          if (active) setSlugChecking(false);
        });
    }, 350);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [backend, form?.slug]);

  if (loading && !form) return <PageSkeleton rows={3} />;
  if (loadError && !form) return <ErrorState description={loadError} onRetry={() => void refresh()} />;
  if (!myArtistProfile || !form) {
    return (
      <SectionCard title="Artist profile unavailable">
        <p className="type-body-sm text-ink-secondary">Start onboarding to create your artist profile.</p>
        <Button asChild className="mt-4"><Link to="/onboarding/artist">Continue onboarding</Link></Button>
      </SectionCard>
    );
  }

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setForm((current) => current ? { ...current, [key]: value } : current);
    setValidation((current) => ({ ...current, [key]: "" }));
  };

  const uploadImage = async (file: File | undefined, purpose: "avatar" | "cover") => {
    if (!file) return;
    setUploading(purpose);
    try {
      const uploaded = await backend.media.upload(file, purpose);
      set(purpose === "avatar" ? "avatarUrl" : "coverUrl", uploaded.url);
    } catch (error) {
      toast.error(toUserMessage(error));
    } finally {
      setUploading(null);
    }
  };

  const validate = () => {
    const errors: Record<string, string> = {};
    if (!form.displayName?.trim()) errors.displayName = "Add your artist or team name.";
    if (!form.primaryCategory) errors.primaryCategory = "Choose your primary category.";
    if (!form.city?.trim()) errors.city = "Add your base city.";
    if ((form.bio?.trim().length ?? 0) > 1_500) errors.bio = "Keep your bio under 1,500 characters.";
    if (form.slug && !isValidArtistSlug(form.slug.trim().toLowerCase())) errors.slug = "Use 3–40 lowercase letters, numbers, or hyphens.";
    if (slugStatus && !slugStatus.available && !slugStatus.current) errors.slug = "That profile address is already in use.";
    if (form.primaryCategory === "tattoo-artists" && tattooConfirmations.some((confirmed) => !confirmed)) {
      errors.tattooHygiene = "Confirm all three hygiene and age requirements before saving.";
    }
    setValidation(errors);
    return Object.keys(errors).length === 0;
  };

  const save = async () => {
    if (!validate()) {
      toast.error("Check the highlighted profile fields.");
      return;
    }
    const patch: ArtistProfilePatch = {
      ...form,
      ...(form.primaryCategory === "tattoo-artists" && tattooConfirmations.every(Boolean)
        ? { tattooHygieneConfirmed: true as const }
        : {}),
    };
    const result = await run((client) => client.market.saveArtistProfile(patch), { success: "Profile saved" });
    if (result) {
      setSavedForm(form);
    }
  };

  const preview = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (dirty && !window.confirm("You have unsaved changes. Preview without saving?")) event.preventDefault();
  };

  const warnUnsaved = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (dirty && !window.confirm("You have unsaved changes. Leave this page without saving?")) event.preventDefault();
  };

  const toggleLanguage = (language: string, checked: boolean) => {
    const languages = form.languages ?? [];
    set("languages", checked ? [...new Set([...languages, language])] : languages.filter((item) => item !== language));
  };

  const setSocial = (key: "instagram" | "youtube" | "website", value: string) => {
    set("socials", { ...(form.socials ?? { instagram: "", youtube: "", website: "" }), [key]: value });
  };

  return (
    <div className="space-y-6 pb-24">
      <PageHeader
        title="Edit artist profile"
        description="Keep your public profile accurate so clients know what to expect."
        actions={
          <Button asChild variant="outline">
            <Link to={publicUrl} target="_blank" onClick={preview}>Preview as client</Link>
          </Button>
        }
      />

      <SectionCard title="Identity" description="Your name and craft are the first things clients see." >
        <div id="identity" className="grid scroll-mt-24 gap-4 sm:grid-cols-2">
          <Field id="profile-name" label="Artist or team name" required error={validation.displayName}>
            <Input id="profile-name" value={form.displayName ?? ""} maxLength={120} onChange={(event) => set("displayName", event.target.value)} />
          </Field>
          <Field id="profile-category" label="Primary category" required error={validation.primaryCategory}>
            <Select value={form.primaryCategory} onValueChange={(value) => set("primaryCategory", value as ArtistProfile["primaryCategory"])}>
              <SelectTrigger id="profile-category" className="min-h-11"><SelectValue placeholder="Choose your craft" /></SelectTrigger>
              <SelectContent>{creativeCategories.map((category) => <SelectItem key={category.slug} value={category.slug}>{category.label}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field id="profile-slug" label="Profile address" error={validation.slug} hint={`cultgig.com/artists/${form.slug || "your-name"}`}>
            <Input id="profile-slug" value={form.slug} maxLength={40} autoCapitalize="none" onChange={(event) => set("slug", event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} />
            <p aria-live="polite" className="mt-1 type-caption text-ink-secondary">
              {slugChecking ? "Checking availability…" : slugStatus?.current ? "This is your current address." : slugStatus?.available ? "Available" : slugStatus ? "Taken" : "Use 3–40 lowercase letters, numbers, and hyphens."}
            </p>
            {slugStatus && !slugStatus.available && slugStatus.suggestions.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {slugStatus.suggestions.map((suggestion) => (
                  <Button key={suggestion} type="button" size="sm" variant="outline" onClick={() => set("slug", suggestion)}>{suggestion}</Button>
                ))}
              </div>
            )}
          </Field>
          <Field id="profile-format" label="Artist or team">
            <Select value={form.artistFormat ?? "solo"} onValueChange={(value) => set("artistFormat", value as ArtistProfile["artistFormat"])}>
              <SelectTrigger id="profile-format" className="min-h-11"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="solo">Solo artist</SelectItem><SelectItem value="group">Group or team</SelectItem></SelectContent>
            </Select>
          </Field>
        </div>
      </SectionCard>

      <SectionCard title="Photos" description="Use a clear profile photo and an image that represents your work.">
        <div id="photo" className="grid scroll-mt-24 gap-6 sm:grid-cols-2">
          <div className="flex items-center gap-4">
            <UserAvatar name={form.displayName ?? ""} src={form.avatarUrl} className="size-16" />
            <input ref={avatarInput} aria-label="Choose profile photo" tabIndex={-1} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => void uploadImage(event.target.files?.[0], "avatar")} />
            <Button type="button" variant="outline" className="min-h-11" disabled={uploading === "avatar"} onClick={() => avatarInput.current?.click()}>
              <UserCircle aria-hidden /> {uploading === "avatar" ? "Uploading…" : "Change profile photo"}
            </Button>
          </div>
          <div className="space-y-2">
            {form.coverUrl && <img src={form.coverUrl} alt="Current profile cover" width={640} height={96} className="h-24 w-full rounded-lg object-cover" />}
            <input ref={coverInput} aria-label="Choose cover image" tabIndex={-1} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(event) => void uploadImage(event.target.files?.[0], "cover")} />
            <Button type="button" variant="outline" className="min-h-11" disabled={uploading === "cover"} onClick={() => coverInput.current?.click()}>
              {uploading === "cover" ? "Uploading…" : "Change cover photo"}
            </Button>
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Location and travel" description="Show clients where you are based and where you can work.">
        <div id="location" className="grid scroll-mt-24 gap-4 sm:grid-cols-2">
          <Field id="profile-city" label="Base city" required error={validation.city}>
            <Input id="profile-city" value={form.city ?? ""} maxLength={80} onChange={(event) => set("city", event.target.value)} />
          </Field>
          <Field id="profile-state" label="State">
            <Input id="profile-state" value={form.state ?? ""} maxLength={80} onChange={(event) => set("state", event.target.value)} />
          </Field>
          <Field id="profile-cities" label="Other cities you serve" hint="Separate cities with commas." className="sm:col-span-2">
            <Input
              id="profile-cities"
              value={(form.travelCities ?? []).join(", ")}
              onChange={(event) => set("travelCities", event.target.value.split(",").map((city) => city.trim()).filter(Boolean))}
            />
          </Field>
          <Field id="profile-travel" label="Travel radius (km)">
            <Input id="profile-travel" type="number" min={0} max={20_000} value={form.travelRadiusKm ?? 0} onChange={(event) => set("travelRadiusKm", Number(event.target.value) || 0)} />
          </Field>
          <Field id="profile-work-mode" label="Where you work">
            <Select value={form.workingMode ?? "on_site"} onValueChange={(value) => set("workingMode", value as ArtistProfile["workingMode"])}>
              <SelectTrigger id="profile-work-mode" className="min-h-11"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="on_site">At the venue</SelectItem><SelectItem value="remote">Remotely</SelectItem><SelectItem value="both">Both</SelectItem></SelectContent>
            </Select>
          </Field>
        </div>
      </SectionCard>

      <SectionCard title="Your story" description="A clear, specific introduction helps clients choose with confidence.">
        <div className="grid gap-4">
          <div id="tagline" className="scroll-mt-24">
          <Field id="profile-tagline" label="Tagline" error={validation.tagline}>
            <Input id="profile-tagline" value={form.tagline ?? ""} maxLength={90} onChange={(event) => set("tagline", event.target.value)} aria-describedby="tagline-count" />
            <p id="tagline-count" className="mt-1 text-right type-caption text-ink-secondary">{(form.tagline ?? "").length}/90</p>
          </Field>
          </div>
          <div id="bio" className="scroll-mt-24">
          <Field id="profile-bio" label="Bio" required error={validation.bio} hint="At least 80 characters are required to publish.">
            <Textarea id="profile-bio" rows={7} maxLength={1_500} value={form.bio ?? ""} onChange={(event) => set("bio", event.target.value)} aria-describedby="bio-count" />
            <p id="bio-count" className="mt-1 text-right type-caption text-ink-secondary">{(form.bio ?? "").length}/1,500</p>
          </Field>
          </div>
          <Field id="profile-experience" label="Years of experience">
            <Input id="profile-experience" type="number" min={0} max={80} value={form.experienceYears ?? 0} onChange={(event) => set("experienceYears", Number(event.target.value) || 0)} />
          </Field>
          <fieldset>
            <legend className="mb-2 type-label text-ink">Languages</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {commonLanguages.map((language) => {
                const checked = (form.languages ?? []).includes(language);
                return (
                  <label key={language} className="flex min-h-11 items-center gap-2 rounded-md border border-line px-3 py-2 type-body-sm">
                    <Checkbox checked={checked} onCheckedChange={(value) => toggleLanguage(language, value === true)} />
                    {language}
                  </label>
                );
              })}
            </div>
          </fieldset>
          <Field id="profile-equipment" label="Equipment notes">
            <Textarea id="profile-equipment" rows={3} maxLength={1_000} value={form.equipmentNotes ?? ""} onChange={(event) => set("equipmentNotes", event.target.value)} />
          </Field>
        </div>
      </SectionCard>

      <SectionCard title="Social links" description="Share an Instagram handle or link, YouTube handle or link, and a secure website address.">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id="profile-instagram" label="Instagram">
            <Input id="profile-instagram" value={form.socials?.instagram ?? ""} maxLength={200} onChange={(event) => setSocial("instagram", event.target.value)} placeholder="@yourhandle" />
          </Field>
          <Field id="profile-youtube" label="YouTube">
            <Input id="profile-youtube" value={form.socials?.youtube ?? ""} maxLength={200} onChange={(event) => setSocial("youtube", event.target.value)} placeholder="@yourchannel" />
          </Field>
          <Field id="profile-website" label="Website">
            <Input id="profile-website" type="url" value={form.socials?.website ?? ""} maxLength={200} onChange={(event) => setSocial("website", event.target.value)} placeholder="https://" />
          </Field>
        </div>
      </SectionCard>

      {form.primaryCategory === "tattoo-artists" && (
        <SectionCard title="Tattoo hygiene confirmation" description="All three statements are required before a tattoo artist profile can be published.">
          <div id="hygiene" className="scroll-mt-24 space-y-3">
            {[
              "I use sterile, single-use needles and gloves.",
              "I follow proper sanitisation for equipment and workspace.",
              "I only tattoo clients aged 18 or above.",
            ].map((statement, index) => (
              <label key={statement} className="flex min-h-11 items-start gap-3 rounded-lg border border-line p-3 type-body-sm">
                <Checkbox
                  checked={tattooConfirmations[index]}
                  onCheckedChange={(checked) => setTattooConfirmations((current) => current.map((value, i) => i === index ? checked === true : value) as [boolean, boolean, boolean])}
                />
                <span>{statement}</span>
              </label>
            ))}
            {validation.tattooHygiene && <p role="alert" className="type-caption text-status-error">{validation.tattooHygiene}</p>}
          </div>
        </SectionCard>
      )}

      <SectionCard title="Publish requirements" description="Terms, privacy, Artist Agreement and 18+ acceptance are recorded during onboarding.">
        <div id="terms" className="scroll-mt-24 flex flex-wrap items-center justify-between gap-3">
          <p className="type-body-sm text-ink-secondary">
            {myArtistProfile.publishGate?.missing.some((item) => item.item === "Terms and privacy acceptance")
              ? "Accept the current legal documents and confirm you are 18 or older to publish."
              : "Current legal document versions and 18+ confirmation are recorded."}
          </p>
          <Button asChild variant="outline">
            <Link to="/onboarding/artist?edit=1&step=8">Review legal documents</Link>
          </Button>
        </div>
      </SectionCard>

      <SectionCard title="Manage your work" description="Portfolio and services are edited in their dedicated sections.">
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link to="/artist/portfolio">Edit portfolio</Link></Button>
          <Button asChild variant="outline"><Link to="/artist/services">Edit services</Link></Button>
        </div>
      </SectionCard>

      <div className="sticky bottom-[var(--bottom-nav-height)] z-header -mx-4 border-t border-line bg-surface/95 p-3 backdrop-blur sm:mx-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p aria-live="polite" className="type-caption text-ink-secondary">{dirty ? "Unsaved changes" : "All changes saved"}</p>
          <div className="flex gap-2">
            <Button asChild variant="outline"><Link to="/artist/profile" onClick={warnUnsaved}>Back to profile</Link></Button>
            <Button disabled={!dirty || pendingWrites > 0 || slugChecking || (slugStatus !== null && !slugStatus.available && !slugStatus.current)} onClick={() => void save()}>
              {pendingWrites > 0 ? "Saving…" : dirty ? "Save changes" : "Saved"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, SectionCard } from "@/components/shared/primitives";
import { OptionCards } from "@/components/shared/OptionCards";
import {
  CITY_OTHER,
  CLIENT_CITY_CHOICES,
  CLIENT_STATES,
  OTHER_CITY_MAX,
  OTHER_CITY_MIN,
  stateForCity,
  validOtherCity,
} from "@/domain/clientOnboardingQuestions";
import { categoryLabel } from "@/data/categories";
import { ONBOARDING_CATEGORIES } from "@/domain/onboardingQuestions";
import { useClientOnboarding } from "@/services/queries";
import { useMarketplace } from "@/state/MarketplaceContext";

const selectClass = "h-11 w-full rounded-lg border border-line bg-surface px-3 type-body text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Where Explore opens and what the gig form starts from. Shares its storage with client onboarding. */
export function DiscoveryDefaultsCard() {
  const { settings, run } = useMarketplace();
  const { data: onboarding } = useClientOnboarding();
  const saved = settings?.discovery;
  const savedCity = saved?.city ?? "";
  const [choice, setChoice] = useState(() => (!savedCity ? "" : stateForCity(savedCity) ? savedCity : CITY_OTHER));
  const [other, setOther] = useState(() => (savedCity && !stateForCity(savedCity) ? savedCity : ""));
  const [state, setState] = useState(() => (savedCity && !stateForCity(savedCity) ? onboarding?.answers.state ?? "" : ""));
  const [categories, setCategories] = useState<string[]>(() => saved?.categories ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const save = async () => {
    const found: Record<string, string> = {};
    if (!choice) found.city = "Choose your home city.";
    if (choice === CITY_OTHER) {
      if (!validOtherCity(other)) found.other = `Use ${OTHER_CITY_MIN} to ${OTHER_CITY_MAX} letters. No numbers or symbols.`;
      if (!state) found.state = "Choose your state.";
    }
    setErrors(found);
    if (Object.keys(found).length) return;
    await run(
      (b) => b.market.updateSettings({ discovery: { city: choice, ...(choice === CITY_OTHER ? { cityOther: other.trim(), state } : {}), categories } }),
      { success: "Discovery defaults saved" },
    );
  };

  return (
    <SectionCard title="Discovery defaults" description="Explore opens on your home city and these categories. Your gig form starts from them too. You can always change them there.">
      <div className="space-y-5">
        <Field id="dd-city" label="Home city" required error={errors.city}>
          <select id="dd-city" className={selectClass} value={choice} onChange={(e) => setChoice(e.target.value)}>
            <option value="" disabled>Choose your city</option>
            {CLIENT_CITY_CHOICES.map((city) => (
              <option key={city} value={city}>{city === CITY_OTHER ? "Other city" : city}</option>
            ))}
          </select>
        </Field>
        {choice === CITY_OTHER && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="dd-other" label="Your city" required error={errors.other} hint={`${OTHER_CITY_MIN} to ${OTHER_CITY_MAX} letters`}>
              <Input id="dd-other" value={other} maxLength={OTHER_CITY_MAX} onChange={(e) => setOther(e.target.value)} />
            </Field>
            <Field id="dd-state" label="State" required error={errors.state}>
              <select id="dd-state" className={selectClass} value={state} onChange={(e) => setState(e.target.value)}>
                <option value="" disabled>Choose your state</option>
                {CLIENT_STATES.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </Field>
          </div>
        )}
        <OptionCards
          legend="Categories you usually hire"
          hint="Choose up to 3."
          options={ONBOARDING_CATEGORIES.map((value) => ({ value, label: categoryLabel(value) }))}
          value={categories}
          onChange={(v) => setCategories(v as string[])}
          multiple
          max={3}
        />
        <Button onClick={() => void save()}>Save defaults</Button>
      </div>
    </SectionCard>
  );
}

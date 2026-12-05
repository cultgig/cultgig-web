import { describe, expect, it } from "vitest";
import { createMemoryStore } from "../storage";
import { createDemoBackend } from "./demoBackend";

describe("demo onboarding for a new artist", () => {
  it("leaves a draft profile that says what is missing, then publishes once there is work to show", async () => {
    const backend = createDemoBackend({ store: createMemoryStore() });
    await backend.auth.signInAsDemoUser!("demo-client-zoe");
    await backend.market.addRole("artist");
    await backend.market.saveOnboardingStep(2, { displayName: "Zoe Sings", primaryCategory: "singers", city: "Mumbai", state: "Maharashtra" });
    await backend.market.saveOnboardingStep(3, {});
    await backend.market.saveOnboardingStep(4, { avatar: { publicId: "demo/a", url: "data:image/png;base64,AA==" } });
    await backend.market.saveOnboardingStep(5, { tagline: "Warm sets", bio: "I sing warm acoustic sets for small weddings, house concerts and office evenings across Mumbai.", languages: ["English"], experienceYears: 3 });
    await backend.market.saveOnboardingStep(6, { services: [{ title: "One hour set", category: "singers", description: "A set", basePricePaise: 1_500_000, unit: "per_event", inclusions: [], addOns: [] }] });
    await backend.market.saveOnboardingStep(7, { weekly: Array.from({ length: 7 }, (_, day) => ({ day, available: true })) });
    await backend.market.saveOnboardingStep(8, {});

    const done = await backend.market.completeOnboarding();
    expect(done.published).toBe(false);
    expect(done.missing.map((item) => item.item).join()).toMatch(/portfolio/i);
    expect((await backend.market.snapshot()).myArtistProfile).toMatchObject({ displayName: "Zoe Sings", published: false });
    expect(await backend.market.listMyServices()).toHaveLength(1);

    for (const track of [1, 2, 3]) {
      await backend.market.addPortfolioItem({ kind: "link", url: `https://vimeo.com/${track}`, title: `Live set ${track}`, caption: "", ownershipConfirmed: true });
    }
    await expect(backend.market.publishProfile()).resolves.toMatchObject({ published: true });
  });
});

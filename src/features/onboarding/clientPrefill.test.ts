import { describe, expect, it } from "vitest";
import { eventTypes } from "@/data/categories";
import { CLIENT_EVENT_TYPES } from "@/domain/clientOnboardingQuestions";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { gigDraftPrefill, prefillCategory } from "./clientPrefill";

const prefill = { city: "Pune", categories: ["mehendi-artists", "music-and-bands"], eventTypes: ["Wedding"], budgetBand: "5k_to_15k" };
const empty = { city: "", eventType: "", budgetMode: "range" as const, budgetMinInr: null, budgetMaxInr: null };

describe("client prefills", () => {
  it("event type options match the gig form's list", () => {
    expect([...CLIENT_EVENT_TYPES]).toEqual([...eventTypes]);
  });

  it("fills the gig form's city, event type and budget band", () => {
    expect(gigDraftPrefill(prefill, empty)).toEqual({ city: "Pune", eventType: "Wedding", budgetMode: "range", budgetMinInr: 5_000, budgetMaxInr: 15_000 });
    expect(gigDraftPrefill({ ...prefill, budgetBand: "not_sure" }, empty)).toMatchObject({ budgetMode: "open_to_quotes" });
    expect(gigDraftPrefill(null, empty)).toEqual({});
  });

  it("never overwrites what the person already entered", () => {
    expect(gigDraftPrefill(prefill, { city: "Goa", eventType: "Birthday", budgetMode: "fixed", budgetMinInr: null, budgetMaxInr: 9_000 })).toEqual({});
  });

  it("picks the first known category for discovery", () => {
    expect(prefillCategory(prefill)).toBe("mehendi-artists");
    expect(prefillCategory({ ...prefill, categories: [] })).toBe("");
    expect(prefillCategory(null)).toBe("");
  });
});

describe("demo client onboarding mirrors the server rules", () => {
  async function fresh() {
    const backend = createDemoBackend({ store: createMemoryStore() });
    await backend.auth.signUp({ email: "demo.new@example.com", password: "correct horse", displayName: "Asha", role: "client" });
    return backend;
  }
  const save = (b: Awaited<ReturnType<typeof fresh>>, step: number, data: Record<string, unknown>, complete = false) => b.market.saveClientOnboarding({ step, data }, complete);

  it("enforces order, option validity, the C2 limit and the Other-city rule", async () => {
    const b = await fresh();
    await expect(save(b, 3, { quickAnswers: {} })).rejects.toThrow(/Complete step 1/);
    await save(b, 1, { role: "client" });
    await expect(save(b, 2, { displayName: "Asha", clientType: "individual", city: "Other", cityOther: "R2", state: "Gujarat" })).rejects.toThrow(/2 to 40 letters/);
    await save(b, 2, { displayName: "Asha", clientType: "individual", city: "Other", cityOther: "Rajkot", state: "Gujarat" });
    await expect(save(b, 3, { quickAnswers: { c5: "daily" } })).rejects.toThrow();
    await expect(save(b, 3, { quickAnswers: { c2: ["music-and-bands", "singers-and-vocalists", "mehendi-artists", "tattoo-artists"] } })).rejects.toThrow(/at most 3/);
    await save(b, 3, { quickAnswers: { c2: ["music-and-bands"] } });
    await expect(b.market.saveClientOnboarding({}, true)).rejects.toThrow(/Terms/);
  });

  it("completes with only name, type, city and terms", async () => {
    const b = await fresh();
    await save(b, 1, { role: "client" });
    await save(b, 2, { displayName: "Asha", clientType: "individual", city: "Mumbai" });
    await save(b, 3, { quickAnswers: {} });
    await save(b, 4, { categories: [] });
    const done = await save(b, 5, { acceptTerms: true }, true);
    expect(done.completed).toBe(true);
    expect((await b.market.snapshot()).viewer?.onboarding.client).toBe("complete");
  });
});

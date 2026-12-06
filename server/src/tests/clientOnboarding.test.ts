import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import { UserModel } from "../models/User";
import { LEGAL_VERSIONS } from "../../../src/domain/legalVersions.js";
import { clearCollections, createFakeAuthSession, startTestDatabase, stopTestDatabase } from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });

type Headers = { Authorization: string };
const call = (headers: Headers, action: string, input: unknown = {}) =>
  request(app).post("/api/rpc").set(headers).send({ action, input });
const save = (headers: Headers, step: number | undefined, data: unknown, complete = false) =>
  call(headers, "saveClientOnboarding", { input: step === undefined ? {} : { step, data }, complete });

async function newClient(id = "clerk_client_1"): Promise<Headers> {
  const headers = fakeAuth.authenticate(id);
  expect((await call(headers, "addRole", { role: "client" })).status).toBe(200);
  return headers;
}

const about = { displayName: "Asha Rao", clientType: "individual", city: "Mumbai" };

async function through(headers: Headers, last: number) {
  const steps: [number, unknown][] = [
    [1, { role: "client" }],
    [2, about],
    [3, { quickAnswers: { c2: ["music-and-bands"], c3: ["Wedding"], c4: "5k_to_15k", c5: "first_time" } }],
    [4, { categories: ["music-and-bands"], budgetBand: "5k_to_15k" }],
    [5, { acceptTerms: true }],
  ];
  for (const [step, data] of steps.slice(0, last)) {
    const response = await save(headers, step, data);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
  }
}

beforeAll(startTestDatabase);
afterAll(stopTestDatabase);
beforeEach(clearCollections);

describe("client onboarding", () => {
  it("starts at step 1 and enforces step order", async () => {
    const headers = await newClient();
    const first = await call(headers, "getClientOnboarding");
    expect(first.body.data).toMatchObject({ step: 1, completedSteps: [], completed: false });
    const skip = await save(headers, 3, { quickAnswers: {} });
    expect(skip.status).toBe(400);
    expect(skip.body.error.message).toMatch(/Complete step 1/);
    await through(headers, 2);
    expect((await save(headers, 4, { categories: [] })).status).toBe(400);
    expect((await save(headers, 5, { acceptTerms: true })).status).toBe(400);
  });

  it("resumes from the server step on another device", async () => {
    const headers = await newClient();
    await through(headers, 3);
    const otherDevice = fakeAuth.authenticate("clerk_client_1");
    const progress = await call(otherDevice, "getClientOnboarding");
    expect(progress.body.data).toMatchObject({ step: 4, completedSteps: [1, 2, 3] });
    expect(progress.body.data.answers).toMatchObject({ displayName: "Asha Rao", city: "Mumbai", state: "Maharashtra", cityChoice: "Mumbai" });
  });

  it("derives the state from a bundled city", async () => {
    const headers = await newClient();
    await save(headers, 1, { role: "client" });
    const response = await save(headers, 2, { ...about, city: "Jaipur", state: "Kerala" });
    expect(response.body.data.answers.state).toBe("Rajasthan");
  });

  it("rejects unknown MCQ options and unknown questions", async () => {
    const headers = await newClient();
    await through(headers, 2);
    for (const quickAnswers of [{ c5: "daily" }, { c9: "x" }, { c2: ["not-a-category"] }, { c8: "price" }, { c3: "Wedding" }, { c2: ["music-and-bands", "music-and-bands"] }]) {
      expect((await save(headers, 3, { quickAnswers })).status, JSON.stringify(quickAnswers)).toBe(400);
    }
    expect((await save(headers, 3, { quickAnswers: {}, extra: 1 })).status).toBe(400);
  });

  it("allows at most 3 categories (C2)", async () => {
    const headers = await newClient();
    await through(headers, 2);
    const four = ["music-and-bands", "singers-and-vocalists", "mehendi-artists", "tattoo-artists"];
    expect((await save(headers, 3, { quickAnswers: { c2: four } })).status).toBe(400);
    expect((await save(headers, 3, { quickAnswers: { c2: four.slice(0, 3) } })).status).toBe(200);
    expect((await save(headers, 4, { categories: four })).status).toBe(400);
  });

  it("validates an 'Other' city (2 to 40 plain-text characters, state required)", async () => {
    const headers = await newClient();
    await save(headers, 1, { role: "client" });
    for (const cityOther of [undefined, "A", "x".repeat(41), "<b>Hack</b>", "Pune 123", "Rajkot; drop"]) {
      const response = await save(headers, 2, { ...about, city: "Other", cityOther, state: "Gujarat" });
      expect(response.status, String(cityOther)).toBe(400);
    }
    expect((await save(headers, 2, { ...about, city: "Other", cityOther: "Rajkot" })).status).toBe(400);
    const ok = await save(headers, 2, { ...about, city: "Other", cityOther: "  Rajkot ", state: "Gujarat" });
    expect(ok.status).toBe(200);
    expect(ok.body.data.answers).toMatchObject({ city: "Rajkot", state: "Gujarat", cityChoice: "Other" });
  });

  it("asks for an organisation name only for company, agency and institution", async () => {
    const headers = await newClient();
    await save(headers, 1, { role: "client" });
    expect((await save(headers, 2, { ...about, clientType: "agency" })).status).toBe(400);
    expect((await save(headers, 2, { ...about, clientType: "agency", organisationName: "Shaadi Co" })).status).toBe(200);
    const individual = await save(headers, 2, { ...about, organisationName: "Ignored" });
    expect(individual.body.data.answers.organisationName).toBe("");
  });

  it("gates completion on name, type, city and terms only", async () => {
    const headers = await newClient();
    await save(headers, 1, { role: "client" });
    const early = await save(headers, undefined, undefined, true);
    expect(early.status).toBe(400);
    expect(early.body.error.message).toMatch(/Your name.*Who you are hiring for.*Your city.*Terms/);
    await save(headers, 2, about);
    expect((await save(headers, undefined, undefined, true)).status).toBe(400);
    await save(headers, 3, { quickAnswers: {} });
    await save(headers, 4, { categories: [] });
    // No photo, gig or optional answers needed.
    const done = await save(headers, 5, { acceptTerms: true }, true);
    expect(done.status).toBe(200);
    expect(done.body.data.completed).toBe(true);
    const user = await UserModel.findOne({ clerkUserId: "clerk_client_1" }).lean<any>().exec();
    expect(user.onboarding.client.completedAt).toBeInstanceOf(Date);
    expect(user.clientProfile).toMatchObject({ displayName: "Asha Rao", clientType: "individual", city: "Mumbai", state: "Maharashtra" });
    expect(user.clientProfile.phone).toBeUndefined();
  });

  it("stamps client terms and agreement but not the artist agreement", async () => {
    const headers = await newClient();
    await through(headers, 5);
    const user = await UserModel.findOne({ clerkUserId: "clerk_client_1" }).lean<any>().exec();
    expect(user.consents).toMatchObject({
      termsVersion: LEGAL_VERSIONS.terms,
      privacyVersion: LEGAL_VERSIONS.privacy,
      clientAgreementVersion: LEGAL_VERSIONS.clientAgreement,
    });
    expect(user.consents.adultConfirmedAt).toBeInstanceOf(Date);
    expect(user.consents.artistAgreementAt ?? null).toBeNull();
    expect(user.consents.artistAgreementVersion ?? "").toBe("");
  });

  it("returns prefill values and reports completion on later reads", async () => {
    const headers = await newClient();
    await through(headers, 5);
    await save(headers, undefined, undefined, true);
    const progress = await call(headers, "getClientOnboarding");
    expect(progress.body.data).toMatchObject({
      completed: true,
      prefill: { city: "Mumbai", categories: ["music-and-bands"], eventTypes: ["Wedding"], budgetBand: "5k_to_15k" },
    });
  });

  it("is client-only and rejects unauthenticated callers", async () => {
    const artist = fakeAuth.authenticate("clerk_artist_1");
    await call(artist, "addRole", { role: "artist" });
    expect((await call(artist, "getClientOnboarding")).status).toBe(403);
    expect((await call(artist, "saveClientOnboarding", { input: {}, complete: false })).status).toBe(403);
    expect((await request(app).post("/api/rpc").send({ action: "getClientOnboarding", input: {} })).status).toBe(401);
  });
});

import { Types } from "mongoose";
import { z } from "zod";
import {
  CITY_OTHER,
  CLIENT_BUDGET_BANDS,
  CLIENT_ONBOARDING_STEPS,
  CLIENT_STATES,
  CLIENT_TYPES,
  CLIENT_TYPES_WITH_ORGANISATION,
  OTHER_CITY_MAX,
  OTHER_CITY_MIN,
  quickAnswersError,
  stateForCity,
  validOtherCity,
  CLIENT_CITY_CHOICES,
  type ClientType,
} from "../../../../src/domain/clientOnboardingQuestions";
import { LEGAL_VERSIONS } from "../../../../src/domain/legalVersions.js";
import { ONBOARDING_CATEGORIES } from "../../../../src/domain/onboardingQuestions";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import { UserModel } from "../../models/User";
import { acceptClientTerms } from "../auth/actions";

const TOTAL_STEPS = CLIENT_ONBOARDING_STEPS.length;

const plainName = (maximum: number, label: string) =>
  z.string().trim().min(1, `Enter ${label}.`).max(maximum, `${label} is too long.`)
    .refine((value) => !/[<>]/.test(value), "Use plain text only.");

const roleStep = z.object({ role: z.literal("client") }).strict();
const aboutStep = z.object({
  displayName: plainName(80, "your name"),
  clientType: z.enum(CLIENT_TYPES),
  organisationName: z.string().trim().max(120).refine((value) => !/[<>]/.test(value), "Use plain text only.").optional(),
  city: z.enum(CLIENT_CITY_CHOICES),
  cityOther: z.string().optional(),
  state: z.enum(CLIENT_STATES).optional(),
}).strict();
const quickStep = z.object({
  quickAnswers: z.record(z.string(), z.unknown()).superRefine((value, context) => {
    const message = quickAnswersError(value);
    if (message) context.addIssue({ code: "custom", message });
  }),
}).strict();
const lookingStep = z.object({
  categories: z.array(z.enum(ONBOARDING_CATEGORIES)).max(3, "Choose at most 3 categories.")
    .refine((items) => new Set(items).size === items.length, "Remove the repeated category."),
  budgetBand: z.enum(CLIENT_BUDGET_BANDS).optional(),
  firstEventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date.").optional().or(z.literal("")),
}).strict();
const termsStep = z.object({ acceptTerms: z.literal(true, { error: "Accept the Terms, Privacy Policy and Client Agreement to continue." }), adultConfirmed: z.literal(true).optional() }).strict();

export const clientOnboardingInput = z.object({
  step: z.number().int().min(1).max(TOTAL_STEPS).optional(),
  data: z.unknown().optional(),
}).strict();

function invalidInput(message: string): never {
  throw new DomainError("invalid_input", message);
}

function parse<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const parsed = schema.safeParse(data ?? {});
  if (!parsed.success) invalidInput(parsed.error.issues[0]?.message ?? "Complete this step with valid details.");
  return parsed.data;
}

type Rec = Record<string, unknown>;
const asRec = (value: unknown): Rec => (value && typeof value === "object" ? (value as Rec) : {});
const str = (value: unknown) => (typeof value === "string" ? value : "");

/** A bundled city, or "Other" with a plain-text name and a state. Throws a user-safe error otherwise. */
export function resolveClientCity(value: { city: string; cityOther?: string; state?: string }): { city: string; state: string } {
  if (value.city !== CITY_OTHER) {
    const state = stateForCity(value.city);
    if (!state) invalidInput("Choose your city.");
    return { city: value.city, state: state! };
  }
  if (!validOtherCity(value.cityOther)) invalidInput(`Enter your city using ${OTHER_CITY_MIN} to ${OTHER_CITY_MAX} letters.`);
  if (!value.state) invalidInput("Choose your state.");
  return { city: value.cityOther!.trim(), state: value.state! };
}

function realDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function loadUser(user: AuthenticatedUser) {
  const record = await UserModel.findById(new Types.ObjectId(user.id)).lean<Rec>().exec();
  if (!record || record.status !== "active") throw new DomainError("not_found", "Your account could not be found.");
  if (!Array.isArray(record.roles) || !record.roles.includes("client")) {
    throw new DomainError("forbidden", "Choose the client role before continuing.");
  }
  return record;
}

function aboutIsValid(profile: Rec): boolean {
  const clientType = str(profile.clientType) as ClientType;
  return Boolean(str(profile.displayName).trim())
    && (CLIENT_TYPES as readonly string[]).includes(clientType)
    && (!CLIENT_TYPES_WITH_ORGANISATION.includes(clientType) || Boolean(str(profile.organisationName).trim()))
    && Boolean(str(profile.city).trim())
    && Boolean(str(profile.state).trim());
}

function termsAccepted(user: Rec): boolean {
  const consents = asRec(user.consents);
  return consents.termsVersion === LEGAL_VERSIONS.terms
    && consents.privacyVersion === LEGAL_VERSIONS.privacy
    && consents.clientAgreementVersion === LEGAL_VERSIONS.clientAgreement
    && Boolean(consents.termsAt)
    && Boolean(consents.adultConfirmedAt);
}

function stepsDone(user: Rec): boolean[] {
  const profile = asRec(user.clientProfile);
  const reached = Number(asRec(asRec(user.onboarding).client).step) || 0;
  return [reached >= 1, aboutIsValid(profile), reached >= 3, reached >= 4, termsAccepted(user)];
}

function missingForGate(user: Rec) {
  const profile = asRec(user.clientProfile);
  const clientType = str(profile.clientType) as ClientType;
  const missing: { item: string; label: string }[] = [];
  if (!str(profile.displayName).trim()) missing.push({ item: "displayName", label: "Your name" });
  if (!(CLIENT_TYPES as readonly string[]).includes(clientType)) missing.push({ item: "clientType", label: "Who you are hiring for" });
  else if (CLIENT_TYPES_WITH_ORGANISATION.includes(clientType) && !str(profile.organisationName).trim()) {
    missing.push({ item: "organisationName", label: "Organisation name" });
  }
  if (!str(profile.city).trim()) missing.push({ item: "city", label: "Your city" });
  if (!termsAccepted(user)) missing.push({ item: "terms", label: "Accept the Terms, Privacy Policy and Client Agreement" });
  return missing;
}

function progress(user: Rec) {
  const done = stepsDone(user);
  const completedSteps = done.flatMap((ok, index) => (ok ? [index + 1] : []));
  const firstOpen = done.findIndex((ok) => !ok);
  const profile = asRec(user.clientProfile);
  const quick = asRec(profile.quickAnswers);
  const city = str(profile.city);
  const completedAt = asRec(asRec(user.onboarding).client).completedAt ?? null;
  return {
    step: firstOpen === -1 ? TOTAL_STEPS : firstOpen + 1,
    totalSteps: TOTAL_STEPS,
    completedSteps,
    missing: missingForGate(user),
    completed: Boolean(completedAt),
    answers: {
      displayName: str(profile.displayName) || str(user.name),
      clientType: str(profile.clientType) || null,
      organisationName: str(profile.organisationName),
      cityChoice: !city ? "" : stateForCity(city) ? city : CITY_OTHER,
      city,
      state: str(profile.state),
      quickAnswers: quick,
      categories: Array.isArray(quick.c2) ? quick.c2 : [],
      budgetBand: str(quick.c4) || null,
      firstEventDate: str(profile.firstEventDate),
      termsAccepted: termsAccepted(user),
    },
    /** What the rest of the app pre-fills from. */
    prefill: {
      city,
      categories: Array.isArray(quick.c2) ? quick.c2 : [],
      eventTypes: Array.isArray(profile.defaultEventTypes) ? profile.defaultEventTypes : [],
      budgetBand: str(quick.c4) || null,
    },
  };
}

export async function getClientOnboarding(user: AuthenticatedUser) {
  return progress(await loadUser(user));
}

async function applyStep(user: AuthenticatedUser, step: number, data: unknown) {
  const id = new Types.ObjectId(user.id);
  const set: Rec = {};
  switch (step) {
    case 1:
      parse(roleStep, data);
      break;
    case 2: {
      const value = parse(aboutStep, data);
      const needsOrganisation = CLIENT_TYPES_WITH_ORGANISATION.includes(value.clientType);
      if (needsOrganisation && !value.organisationName?.trim()) invalidInput("Add your organisation's name.");
      const { city, state } = resolveClientCity(value);
      set["clientProfile.displayName"] = value.displayName;
      set["clientProfile.clientType"] = value.clientType;
      set["clientProfile.organisationName"] = needsOrganisation ? value.organisationName!.trim() : "";
      set["clientProfile.city"] = city;
      set["clientProfile.state"] = state;
      set.name = value.displayName;
      set.city = city;
      break;
    }
    case 3: {
      const { quickAnswers } = parse(quickStep, data);
      const answers = quickAnswers as Rec;
      set["clientProfile.quickAnswers"] = answers;
      set["clientProfile.defaultEventTypes"] = Array.isArray(answers.c3) ? answers.c3 : [];
      break;
    }
    case 4: {
      const value = parse(lookingStep, data);
      if (value.firstEventDate && !realDate(value.firstEventDate)) invalidInput("Use a valid date.");
      if (value.firstEventDate && value.firstEventDate < new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)) {
        invalidInput("Choose a date that has not passed.");
      }
      const current = asRec(asRec((await UserModel.findById(id).select("clientProfile.quickAnswers").lean<Rec>().exec())?.clientProfile).quickAnswers);
      const next: Rec = { ...current, c2: value.categories };
      if (value.budgetBand) next.c4 = value.budgetBand; else delete next.c4;
      set["clientProfile.quickAnswers"] = next;
      set["clientProfile.firstEventDate"] = value.firstEventDate ?? "";
      break;
    }
    case 5:
      parse(termsStep, data);
      await acceptClientTerms(user, {
        termsVersion: LEGAL_VERSIONS.terms,
        privacyVersion: LEGAL_VERSIONS.privacy,
        clientAgreementVersion: LEGAL_VERSIONS.clientAgreement,
        adultConfirmed: true,
      });
      break;
    default:
      invalidInput("Choose an onboarding step from 1 to 5.");
  }
  await UserModel.updateOne(
    { _id: id, status: "active" },
    { ...(Object.keys(set).length ? { $set: set } : {}), $max: { "onboarding.client.step": step } },
    { runValidators: true },
  ).exec();
}

export async function saveClientOnboarding(user: AuthenticatedUser, input: unknown, complete: boolean) {
  const parsed = parse(clientOnboardingInput, input);
  let record = await loadUser(user);
  if (parsed.step !== undefined) {
    const done = stepsDone(record);
    for (let previous = 1; previous < parsed.step; previous += 1) {
      if (!done[previous - 1]) invalidInput(`Complete step ${previous} before saving step ${parsed.step}.`);
    }
    await applyStep(user, parsed.step, parsed.data);
    record = await loadUser(user);
  } else if (!complete) {
    invalidInput("Choose an onboarding step to save.");
  }
  if (complete) {
    const missing = missingForGate(record);
    if (missing.length) invalidInput(`Add the following before finishing: ${missing.map((item) => item.label).join(", ")}.`);
    const now = new Date();
    await UserModel.updateOne(
      { _id: new Types.ObjectId(user.id), status: "active", "onboarding.client.completedAt": null },
      { $set: { "onboarding.client.completedAt": now, "clientProfile.completedAt": now }, $max: { "onboarding.client.step": TOTAL_STEPS } },
    ).exec();
    record = await loadUser(user);
  }
  return progress(record);
}

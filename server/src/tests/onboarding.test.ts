import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../app";
import { ArtistProfileModel, MediaAssetModel, PortfolioItemModel, ReportModel } from "../models/Marketplace";
import { UserModel } from "../models/User";
import {
  ONBOARDING_CATEGORY_FOLLOW_UPS,
  ONBOARDING_CATEGORIES,
  ONBOARDING_CORE_QUESTIONS,
} from "../../../src/domain/onboardingQuestions";
import { LEGAL_VERSIONS } from "../../../src/domain/legalVersions.js";
import {
  clearCollections,
  createFakeAuthSession,
  startTestDatabase,
  stopTestDatabase,
} from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });

async function call(headers: { Authorization: string }, action: string, input: unknown = {}) {
  return request(app).post("/api/rpc").set(headers).send({ action, input });
}

async function createArtist(clerkUserId: string) {
  const headers = fakeAuth.authenticate(clerkUserId);
  const roleResponse = await call(headers, "addRole", { role: "artist" });
  expect(roleResponse.status).toBe(200);
  return headers;
}

async function createConfirmedImage(clerkUserId: string, purpose: "avatar" | "cover") {
  const user = await UserModel.findOne({ clerkUserId }).lean().exec();
  if (!user) throw new Error("Test user was not bootstrapped.");
  const publicId = `test/${clerkUserId}/${purpose}`;
  const url = `https://res.cloudinary.com/test/image/upload/${publicId}.jpg`;
  await MediaAssetModel.create({
    ownerId: user._id,
    publicId,
    purpose,
    resourceType: "image",
    bytes: 100,
    mime: "image/jpeg",
    url,
    status: "linked",
  });
  return { publicId, url, bytes: 100 };
}

const commonAnswers = {
  workStyle: "solo",
  monthlyBookings: "just_starting",
  eventSpecialties: ["wedding"],
  typicalPriceBand: "5k_to_15k",
  bookingStyle: "both",
  travelPreference: "my_city_only",
  replySpeed: "same_day",
  goal: "more_bookings",
};

async function saveCompleteOnboarding(headers: { Authorization: string }, clerkUserId: string) {
  const avatar = await createConfirmedImage(clerkUserId, "avatar");
  const cover = await createConfirmedImage(clerkUserId, "cover");
  expect((await call(headers, "saveOnboardingStep", {
    step: 2,
    data: {
      displayName: "Example Studio",
      primaryCategory: "photography-and-videography",
      city: "Mumbai",
      state: "Maharashtra",
    },
  })).status).toBe(200);
  expect((await call(headers, "saveOnboardingStep", {
    step: 3,
    data: { ...commonAnswers, styles: ["candid"], deliverables: "edited_only", deliveryTime: "within_7_days" },
  })).status).toBe(200);
  expect((await call(headers, "saveOnboardingStep", {
    step: 4,
    data: {
      avatar,
      cover,
    },
  })).status).toBe(200);
  expect((await call(headers, "saveOnboardingStep", {
    step: 5,
    data: {
      tagline: "Photography for celebrations",
      bio: "A".repeat(90),
      languages: ["English"],
      experienceYears: 2,
      socials: { instagram: "", youtube: "", website: "" },
    },
  })).status).toBe(200);
  const serviceSave = await call(headers, "saveOnboardingStep", {
    step: 6,
    data: {
      services: [{
        title: "Event photography",
        category: "photography-and-videography",
        description: "Full event coverage.",
        basePricePaise: 25_000,
        unit: "per_event",
        inclusions: [],
        addOns: [],
        travelFeePaise: 0,
      }],
    },
  });
  expect(serviceSave.status, JSON.stringify(serviceSave.body)).toBe(200);
  expect((await call(headers, "saveOnboardingStep", {
    step: 7,
    data: {
      weekly: Array.from({ length: 7 }, (_, day) => ({ day, available: day < 5 })),
      leadTimeDays: 2,
      maxBookingsPerDay: 1,
    },
  })).status).toBe(200);
  expect((await call(headers, "saveOnboardingStep", {
    step: 8,
    data: {
      termsAccepted: true,
      privacyAccepted: true,
      artistAgreementAccepted: true,
      adultConfirmed: true,
    },
  })).status).toBe(200);
}

describe("server-owned artist onboarding", () => {
  beforeAll(startTestDatabase);
  beforeEach(clearCollections);
  afterAll(stopTestDatabase);

  it("does not allow jumping ahead to step 6 before steps 2 through 5 are valid", async () => {
    const headers = await createArtist("clerk-onboarding-jump");
    const response = await call(headers, "saveOnboardingStep", {
      step: 6,
      data: { services: [] },
    });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("invalid_input");
    expect(response.body.error.message).toContain("step 2");
  });

  it("rejects unknown quick-answer fields and options, including the decorator setupTime enum", async () => {
    const headers = await createArtist("clerk-onboarding-invalid");
    await call(headers, "saveOnboardingStep", {
      step: 2,
      data: {
        displayName: "Example Decor",
        primaryCategory: "decorators-and-florists",
        city: "Mumbai",
        state: "Maharashtra",
      },
    });

    const invalid = await call(headers, "saveOnboardingStep", {
      step: 3,
      data: {
        ...commonAnswers,
        kind: "decorator",
        styles: ["floral"],
        setupTime: "whenever",
        unexpected: "not allowed",
      },
    });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("invalid_input");

    const valid = await call(headers, "saveOnboardingStep", {
      step: 3,
      data: {
        ...commonAnswers,
        kind: "decorator",
        styles: ["floral"],
        setupTime: "2_to_4h",
      },
    });
    expect(valid.status).toBe(200);

    const tooManySpecialties = await call(headers, "saveOnboardingStep", {
      step: 3,
      data: {
        ...commonAnswers,
        eventSpecialties: ["wedding", "corporate", "birthday_party", "private_party"],
        kind: "decorator",
        styles: ["floral"],
        setupTime: "2_to_4h",
      },
    });
    expect(tooManySpecialties.status).toBe(400);
    expect(tooManySpecialties.body.error.code).toBe("invalid_input");
  });

  it("accepts every shared category question definition and persists partial quick-question pages", async () => {
    const validAnswer = (question: (typeof ONBOARDING_CORE_QUESTIONS)[number]) => (
      question.kind === "single"
        ? question.options[0]
        : question.kind === "multi"
          ? [question.options[0]]
          : "A creative professional describing original work"
    );

    for (const [index, category] of ONBOARDING_CATEGORIES.entries()) {
      const headers = await createArtist(`clerk-onboarding-config-${index}`);
      await call(headers, "saveOnboardingStep", {
        step: 2,
        data: {
          displayName: `Config Artist ${index}`,
          primaryCategory: category,
          city: "Mumbai",
          state: "Maharashtra",
        },
      });
      const questions = [
        ...ONBOARDING_CORE_QUESTIONS,
        ...ONBOARDING_CATEGORY_FOLLOW_UPS[category],
      ];
      const answers = Object.fromEntries(questions.map((question) => [question.key, validAnswer(question)]));
      if (category === "tattoo-artists") {
        Object.assign(answers, {
          sterileSingleUseNeedlesAndGloves: true,
          sanitizedEquipmentAndWorkspace: true,
          clients18OrAbove: true,
        });
      }

      const response = await call(headers, "saveOnboardingStep", { step: 3, data: answers });
      expect(response.status, `${category}: ${JSON.stringify(response.body)}`).toBe(200);
    }

    const partialHeaders = await createArtist("clerk-onboarding-partial-questions");
    await call(partialHeaders, "saveOnboardingStep", {
      step: 2,
      data: {
        displayName: "Partial Question Artist",
        primaryCategory: "other-creative-professionals",
        city: "Mumbai",
        state: "Maharashtra",
      },
    });
    const partial = await call(partialHeaders, "saveOnboardingStep", {
      step: 3,
      data: { workStyle: "solo", monthlyBookings: "1_to_3", other: "unfinished" },
    });
    const resumed = await call(fakeAuth.authenticate("clerk-onboarding-partial-questions"), "getOnboarding");

    expect(partial.status).toBe(200);
    expect(partial.body.data.step).toBe(3);
    expect(resumed.body.data.profile.quickAnswers).toMatchObject({ workStyle: "solo", monthlyBookings: "1_to_3", other: "unfinished" });
    expect(resumed.body.data.step).toBe(3);
  });

  it("resumes at the server step from a second authenticated session", async () => {
    const firstDevice = await createArtist("clerk-onboarding-resume");
    const basics = {
      displayName: "Resume Artist",
      primaryCategory: "music-and-bands",
      city: "Pune",
      state: "Maharashtra",
    };
    const save = await call(firstDevice, "saveOnboardingStep", { step: 2, data: basics });
    expect(save.status).toBe(200);
    expect(save.body.data.step).toBe(3);

    const secondDevice = fakeAuth.authenticate("clerk-onboarding-resume");
    const resumed = await call(secondDevice, "getOnboarding");

    expect(resumed.status).toBe(200);
    expect(resumed.body.data).toMatchObject({
      step: 3,
      completedSteps: [1, 2],
      profile: basics,
    });
  });

  it("preserves common answers and clears category-specific answers when the category changes", async () => {
    const headers = await createArtist("clerk-onboarding-category-change");
    const basics = {
      displayName: "Changing Artist",
      primaryCategory: "photography-and-videography",
      city: "Mumbai",
      state: "Maharashtra",
    };
    await call(headers, "saveOnboardingStep", { step: 2, data: basics });
    await call(headers, "saveOnboardingStep", {
      step: 3,
      data: { ...commonAnswers, styles: ["candid"], deliverables: "edited_only", deliveryTime: "within_7_days" },
    });

    const changed = await call(headers, "saveOnboardingStep", {
      step: 2,
      data: { ...basics, primaryCategory: "music-and-bands" },
    });

    expect(changed.status).toBe(200);
    expect(changed.body.data.profile.quickAnswers).toMatchObject(commonAnswers);
    expect(changed.body.data.profile.quickAnswers.styles).toBeUndefined();
    expect(changed.body.data.profile.quickAnswers.deliverables).toBeUndefined();
  });

  it("persists valid partial profile data for blur autosave without advancing the step", async () => {
    const clerkUserId = "clerk-onboarding-partial-profile";
    const headers = await createArtist(clerkUserId);
    const avatar = await createConfirmedImage(clerkUserId, "avatar");
    await call(headers, "saveOnboardingStep", {
      step: 2,
      data: {
        displayName: "Partial Artist",
        primaryCategory: "photography-and-videography",
        city: "Mumbai",
        state: "Maharashtra",
      },
    });
    await call(headers, "saveOnboardingStep", {
      step: 3,
      data: { ...commonAnswers, styles: ["candid"], deliverables: "edited_only", deliveryTime: "within_7_days" },
    });
    await call(headers, "saveOnboardingStep", {
      step: 4,
      data: {
        avatar,
      },
    });

    const saved = await call(headers, "saveOnboardingStep", {
      step: 5,
      data: { bio: "A draft bio saved when the field loses focus." },
    });

    expect(saved.status).toBe(200);
    expect(saved.body.data.step).toBe(5);
    expect(saved.body.data.profile.bio).toBe("A draft bio saved when the field loses focus.");
    expect(saved.body.data.profile.tagline).toBe("");
  });

  it("creates an admin review flag when tattoo hygiene confirmations are accepted", async () => {
    const headers = await createArtist("clerk-tattoo-onboarding");
    await call(headers, "saveOnboardingStep", {
      step: 2,
      data: {
        displayName: "Studio Ink",
        primaryCategory: "tattoo-artists",
        city: "Mumbai",
        state: "Maharashtra",
      },
    });
    const response = await call(headers, "saveOnboardingStep", {
      step: 3,
      data: {
        ...commonAnswers,
        kind: "tattoo",
        sterileSingleUseNeedlesAndGloves: true,
        sanitizedEquipmentAndWorkspace: true,
        clients18OrAbove: true,
      },
    });
    const profile = await ArtistProfileModel.findOne({ slug: /studio-ink/ }).lean().exec();
    const reviewFlag = await ReportModel.findOne({ reason: "tattoo_hygiene_review" }).lean().exec();

    expect(response.status).toBe(200);
    expect(profile?.tattooHygieneConfirmedAt).toBeTruthy();
    expect(reviewFlag?.targetType).toBe("artist_profile");
  });

  it("completes onboarding but keeps the profile draft and returns portfolio publishing requirements", async () => {
    const headers = await createArtist("clerk-onboarding-complete");
    await saveCompleteOnboarding(headers, "clerk-onboarding-complete");

    const response = await call(headers, "completeOnboarding");
    const user = await UserModel.findOne({ clerkUserId: "clerk-onboarding-complete" }).lean().exec();
    const profile = await ArtistProfileModel.findOne({ userId: user?._id }).lean().exec();

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      completed: true,
      published: false,
      missing: [{ item: "At least 3 active portfolio items", screen: "/artist/portfolio" }],
    });
    expect(user?.onboarding.artist.completedAt).toBeTruthy();
    expect(user?.consents).toMatchObject({
      termsVersion: LEGAL_VERSIONS.terms,
      privacyVersion: LEGAL_VERSIONS.privacy,
      artistAgreementVersion: LEGAL_VERSIONS.artistAgreement,
    });
    expect(profile?.status).toBe("draft");
  });

  it("returns public specialty chips without exposing quick-answer internals or the owner's price band", async () => {
    const headers = await createArtist("clerk-onboarding-public-chips");
    await saveCompleteOnboarding(headers, "clerk-onboarding-public-chips");
    const user = await UserModel.findOne({ clerkUserId: "clerk-onboarding-public-chips" }).lean().exec();
    const profile = await ArtistProfileModel.findOne({ userId: user?._id }).exec();
    expect(profile).toBeTruthy();
    if (!profile) return;
    profile.status = "published";
    await profile.save();

    const response = await call(headers, "getPublicArtist", { slug: profile.slug });
    response.body.data = response.body.data.artist;

    expect(response.status).toBe(200);
    expect(response.body.data.specialties).toEqual(expect.arrayContaining(["Wedding", "Candid"]));
    expect(response.body.data.eventSpecialtyChips).toEqual(["Wedding"]);
    expect(response.body.data.quickAnswers).toBeUndefined();
    expect(response.body.data.typicalPriceBand).toBeUndefined();
  });

  it("publishes automatically at completion when the gate passes", async () => {
    const headers = await createArtist("clerk-onboarding-publish");
    await saveCompleteOnboarding(headers, "clerk-onboarding-publish");
    const profile = await ArtistProfileModel.findOne({ userId: (await UserModel.findOne({ clerkUserId: "clerk-onboarding-publish" }).lean().exec())?._id }).exec();
    expect(profile).toBeTruthy();
    for (let index = 0; index < 3; index += 1) {
      await PortfolioItemModel.create({
        artistId: profile?._id,
        kind: "image",
        url: `https://res.cloudinary.com/test/image/upload/work-${index}.jpg`,
        title: `Portfolio ${index + 1}`,
        order: index,
      });
    }

    const response = await call(headers, "completeOnboarding");
    const published = await ArtistProfileModel.findById(profile?._id).lean().exec();

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ completed: true, published: true, missing: [] });
    expect(published?.status).toBe("published");
    expect(published?.publishedAt).toBeTruthy();
  });
});

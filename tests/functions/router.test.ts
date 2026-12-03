import { describe, expect, it } from "vitest";
import { createRouterDependencies, routeRequest } from "../../functions/cultgig-api/src/router";
import { FakeDb } from "./fakeDb";

const fixedNow = "2026-12-03T07:30:00.000Z";

function setupRouter() {
  const db = new FakeDb();
  db.seed("users", "user-1", {
    status: "active",
    roles: ["client"],
    activeRole: "client",
    emailVerified: true,
  });
  const events: Record<string, unknown>[] = [];
  const dependencies = createRouterDependencies(db, (event) => events.push(event), () => fixedNow);
  return { db, dependencies, events };
}

function validArtistOnboardingInput() {
  return {
    personal: { displayName: "Artist User", phone: "9876543210", city: "Mumbai", avatarUrl: "" },
    identity: {
      displayName: "Artist User",
      primaryCategory: "music-and-bands",
      secondaryCategories: [],
      artistFormat: "solo",
      experienceYears: 2,
      languages: ["English"],
      bio: "An experienced artist creating memorable live performances for events.",
      tagline: "Live performances for your special event",
    },
    services: [{
      id: "service-one",
      title: "Live set",
      description: "A live performance.",
      category: "music-and-bands",
      format: "on_site",
      pricingMode: "starting_at",
      duration: "Two hours",
      inclusions: [],
      exclusions: [],
      priceInr: 5_000,
    }],
    portfolio: [],
    availability: {
      unavailableDates: [],
      travelRadiusKm: 50,
      travelCities: [],
      workingMode: "on_site",
      equipmentNotes: "",
    },
  };
}

describe("Cultgig Function router", () => {
  it("rejects unknown actions as invalid input", async () => {
    const { dependencies } = setupRouter();

    await expect(routeRequest({ action: "not-an-action", payload: {} }, null, dependencies)).resolves.toEqual({
      ok: false,
      code: "invalid_input",
      message: "Unknown action.",
    });
  });

  describe("server-controlled account roles and onboarding", () => {
    it("bootstraps a user and settings once, ignoring later role hints", async () => {
      const db = new FakeDb();
      db.seedAuthUser("new-user", {
        email: "new@example.com",
        name: "New User",
        phone: "",
        emailVerification: true,
        createdAt: fixedNow,
      });
      const dependencies = createRouterDependencies(db, () => undefined, () => fixedNow);

      const first = await routeRequest(
        { action: "bootstrapUser", payload: { roleHint: "artist" } },
        "new-user",
        dependencies,
      );
      const second = await routeRequest(
        { action: "bootstrapUser", payload: { roleHint: "client" } },
        "new-user",
        dependencies,
      );

      expect(first).toMatchObject({
        ok: true,
        data: { id: "new-user", roles: ["artist"], activeRole: "artist", emailVerified: true },
      });
      expect(second).toMatchObject({ ok: true, data: { roles: ["artist"], activeRole: "artist" } });
      expect(await db.listRows("users")).toHaveLength(1);
      expect(await db.listRows("userSettings")).toHaveLength(1);
    });

    it("defaults bootstrap without a role hint to the client role", async () => {
      const db = new FakeDb();
      db.seedAuthUser("google-user", {
        email: "google@example.com",
        name: "Google User",
        phone: "",
        emailVerification: false,
        createdAt: fixedNow,
      });
      const dependencies = createRouterDependencies(db, () => undefined, () => fixedNow);

      await expect(routeRequest(
        { action: "bootstrapUser", payload: {} },
        "google-user",
        dependencies,
      )).resolves.toMatchObject({
        ok: true,
        data: { roles: ["client"], activeRole: "client", emailVerified: false },
      });
    });

    it("cannot use a role action to change another user's role", async () => {
      const db = new FakeDb();
      db.seed("users", "user-1", { status: "active", roles: ["artist", "client"], activeRole: "client" });
      db.seed("users", "user-2", { status: "active", roles: ["artist"], activeRole: "artist" });
      const dependencies = createRouterDependencies(db, () => undefined, () => fixedNow);

      await expect(routeRequest(
        { action: "setActiveRole", payload: { role: "client", userId: "user-2" } },
        "user-1",
        dependencies,
      )).resolves.toMatchObject({ ok: false, code: "invalid_input" });
      await expect(routeRequest(
        { action: "addRole", payload: { role: "client", userId: "user-2" } },
        "user-1",
        dependencies,
      )).resolves.toMatchObject({ ok: false, code: "invalid_input" });

      expect(await db.getRow("users", "user-2")).toMatchObject({ roles: ["artist"], activeRole: "artist" });
      expect(await db.getRow("users", "user-1")).toMatchObject({ activeRole: "client" });
    });

    it("adds a selected second role and only switches to roles already enabled", async () => {
      const db = new FakeDb();
      db.seed("users", "user-1", {
        status: "active",
        roles: ["client"],
        activeRole: "client",
        onboardingArtist: "complete",
      });
      const dependencies = createRouterDependencies(db, () => undefined, () => fixedNow);

      await expect(routeRequest(
        { action: "setActiveRole", payload: { role: "artist" } },
        "user-1",
        dependencies,
      )).resolves.toMatchObject({ ok: false, code: "forbidden" });
      await expect(routeRequest(
        { action: "addRole", payload: { role: "artist" } },
        "user-1",
        dependencies,
      )).resolves.toMatchObject({ ok: true });

      expect(await db.getRow("users", "user-1")).toMatchObject({
        roles: ["client", "artist"],
        activeRole: "artist",
        onboardingArtist: "not_started",
      });
    });

    it("only completes artist onboarding through the validated artist action", async () => {
      const db = new FakeDb();
      db.seed("users", "artist-user", {
        status: "active",
        roles: ["artist"],
        activeRole: "artist",
        onboardingArtist: "not_started",
        onboardingClient: "not_started",
      });
      const dependencies = createRouterDependencies(db, () => undefined, () => fixedNow);

      await expect(routeRequest(
        { action: "updateAccount", payload: { onboardingArtist: "complete" } },
        "artist-user",
        dependencies,
      )).resolves.toMatchObject({ ok: false, code: "invalid_input" });
      await expect(routeRequest(
        { action: "saveArtistOnboarding", payload: { input: {}, complete: true } },
        "artist-user",
        dependencies,
      )).resolves.toMatchObject({ ok: false, code: "invalid_input" });
      expect(await db.getRow("users", "artist-user")).toMatchObject({ onboardingArtist: "not_started" });

      const input = validArtistOnboardingInput();

      await expect(routeRequest(
        { action: "saveArtistOnboarding", payload: { input, complete: true } },
        "artist-user",
        dependencies,
      )).resolves.toMatchObject({ ok: true });
      expect(await db.getRow("users", "artist-user")).toMatchObject({
        onboardingArtist: "complete",
        displayName: "Artist User",
        city: "Mumbai",
      });
    });

    it("requires the artist role to save artist onboarding", async () => {
      const db = new FakeDb();
      db.seed("users", "client-user", {
        status: "active",
        roles: ["client"],
        activeRole: "client",
        onboardingArtist: "not_started",
      });
      const dependencies = createRouterDependencies(db, () => undefined, () => fixedNow);

      await expect(routeRequest(
        { action: "saveArtistOnboarding", payload: { input: validArtistOnboardingInput(), complete: false } },
        "client-user",
        dependencies,
      )).resolves.toMatchObject({ ok: false, code: "forbidden" });
      expect(await db.getRow("users", "client-user")).toMatchObject({ onboardingArtist: "not_started" });
    });

    it("validates account details against the supported Indian cities and phone format", async () => {
      const db = new FakeDb();
      db.seed("users", "user-1", { status: "active", roles: ["client"], activeRole: "client", displayName: "Old Name" });
      const dependencies = createRouterDependencies(db, () => undefined, () => fixedNow);

      await expect(routeRequest(
        { action: "updateAccount", payload: { displayName: "New Name", city: "Atlantis", phone: "123" } },
        "user-1",
        dependencies,
      )).resolves.toMatchObject({ ok: false, code: "invalid_input" });
      expect(await db.getRow("users", "user-1")).toMatchObject({ displayName: "Old Name" });

      await expect(routeRequest(
        { action: "updateAccount", payload: { displayName: "New Name", city: "Pune", phone: "+91 98765 43210" } },
        "user-1",
        dependencies,
      )).resolves.toMatchObject({ ok: true });
      expect(await db.getRow("users", "user-1")).toMatchObject({
        displayName: "New Name",
        city: "Pune",
        phone: "+91 98765 43210",
      });
    });
  });

  it("rejects payloads that do not match the action schema", async () => {
    const { dependencies } = setupRouter();

    await expect(routeRequest({ action: "ping", payload: { userId: "spoofed" } }, "user-1", dependencies)).resolves.toMatchObject({
      ok: false,
      code: "invalid_input",
    });
  });

  it("requires the Appwrite user ID for non-public actions", async () => {
    const { dependencies } = setupRouter();

    await expect(routeRequest({ action: "ping", payload: {} }, null, dependencies)).resolves.toMatchObject({
      ok: false,
      code: "unauthenticated",
    });
  });

  it("allows registered public actions without a caller ID", async () => {
    const { dependencies } = setupRouter();

    await expect(routeRequest({ action: "publicSnapshot", payload: {} }, null, dependencies)).resolves.toMatchObject({
      ok: false,
      code: "not_configured",
    });
  });

  it("returns only the caller ID from the authenticated ping action", async () => {
    const { dependencies } = setupRouter();

    await expect(routeRequest({ action: "ping", payload: {} }, "user-1", dependencies)).resolves.toEqual({
      ok: true,
      data: { userId: "user-1" },
    });
  });

  it("enforces the ping rate limit using the database helper", async () => {
    const { dependencies } = setupRouter();
    for (let count = 0; count < 60; count += 1) {
      await dependencies.rateLimit("ping:user-1", 60, 60);
    }

    await expect(routeRequest({ action: "ping", payload: {} }, "user-1", dependencies)).resolves.toMatchObject({
      ok: false,
      code: "conflict",
      message: "Too many requests. Please try again later.",
    });
  });
});

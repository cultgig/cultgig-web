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

describe("Cultgig Function router", () => {
  it("rejects unknown actions as invalid input", async () => {
    const { dependencies } = setupRouter();

    await expect(routeRequest({ action: "not-an-action", payload: {} }, null, dependencies)).resolves.toEqual({
      ok: false,
      code: "invalid_input",
      message: "Unknown action.",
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

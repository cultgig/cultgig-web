import mongoose from "mongoose";
import request from "supertest";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MONGO_FREE_BYTES } from "../../../src/domain/freeLimits";
import { IDEMPOTENT_RPC_ACTIONS } from "../../../src/services/backend/rpcPolicy";
import { createApp } from "../app";
import { env } from "../config/env";
import { logger } from "../lib/logger";
import { createOpsCounter } from "../lib/opsCounter";
import { EmailLogModel, JobRunModel } from "../models/Marketplace";
import { UserModel } from "../models/User";
import { readQuota, resetLimitsForTests } from "../modules/limits";
import type { MediaCloudinaryAdapter } from "../modules/media/actions";
import { reserveDailyEmailSlot } from "../modules/notifications";
import { istDateOnly } from "../../../src/domain/availability";
import { resetPublicProfileCacheForTests } from "../routes/publicProfiles";
import { actionRegistry } from "../rpc/registry";
import { resetRpcRateLimitsForTests } from "../rpc/router";
import * as profiles from "../modules/artistProfile/actions";
import { clearCollections, createFakeAuthSession, seedUser, startTestDatabase, stopTestDatabase } from "./helpers";

const fakeAuth = createFakeAuthSession();
const ping = vi.fn(async () => ({ status: "ok" }));
const usage = vi.fn(async () => ({ credits: { usage: 5, limit: 25 } }) as unknown);
const media = {
  cloudName: "test-cloud",
  apiKey: "test-api-key",
  sign: () => "test-signature",
  getResource: vi.fn(),
  destroy: vi.fn(),
  ping,
  usage,
} as unknown as MediaCloudinaryAdapter;
const app = createApp({ authDependencies: fakeAuth.authDependencies, mediaDependencies: media });
const rpc = (action: string, input: unknown = {}, headers: Record<string, string> = {}) =>
  request(app).post("/api/rpc").set(headers).send({ action, input });
const CRON = "cron-test-secret-value";
const original = { secret: env.CRON_SECRET, maintenance: env.MAINTENANCE_MODE };

beforeAll(startTestDatabase);
beforeEach(async () => {
  await clearCollections();
  resetLimitsForTests();
  resetRpcRateLimitsForTests();
  resetPublicProfileCacheForTests();
  ping.mockClear();
  usage.mockClear();
  env.CRON_SECRET = CRON;
  env.MAINTENANCE_MODE = false;
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  env.CRON_SECRET = original.secret;
  env.MAINTENANCE_MODE = original.maintenance;
  await stopTestDatabase();
});

describe("health", () => {
  it("answers publicly without touching the database or a provider", async () => {
    const response = await request(app).get("/health");
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ ok: true, maintenance: false });
    expect(Object.keys(response.body).sort()).toEqual(["maintenance", "ok", "time"]);
    expect(ping).not.toHaveBeenCalled();
  });

  it("keeps the deep check behind the cron secret", async () => {
    expect((await request(app).get("/health/deep")).status).toBe(401);
    expect((await request(app).get("/health/deep").set("x-cron-secret", "wrong")).status).toBe(401);
    expect(ping).not.toHaveBeenCalled();
  });

  it("pings the database and Cloudinary and reports versions and uptime, with no secrets", async () => {
    const response = await request(app).get("/health/deep").set("x-cron-secret", CRON);
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ ok: true, checks: { database: { ok: true }, cloudinary: { ok: true } } });
    expect(response.body.versions.node).toBe(process.versions.node);
    expect(response.body.uptimeSeconds).toBeGreaterThanOrEqual(0);
    const text = JSON.stringify(response.body);
    for (const secret of [CRON, "test-api-key", "test-signature", mongoose.connection.host]) expect(text).not.toContain(secret);
  });

  it("is unhealthy when Cloudinary can't be reached, without repeating what it said", async () => {
    ping.mockRejectedValueOnce(new Error("Invalid api_key 123456789"));
    const response = await request(app).get("/health/deep").set("x-cron-secret", CRON);
    expect(response.status).toBe(503);
    expect(response.body.checks.cloudinary.ok).toBe(false);
    expect(JSON.stringify(response.body)).not.toContain("123456789");
  });
});

describe("quota warnings", () => {
  it("reports and logs every budget that is close to its limit", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    const now = new Date();
    await EmailLogModel.create({ day: istDateOnly(now), count: 90 });
    await JobRunModel.create({ name: "runDueJobs", ranAt: new Date(now.valueOf() - 45 * 60_000), summary: {} });
    vi.spyOn(mongoose.connection.db!, "stats").mockResolvedValue({ dataSize: MONGO_FREE_BYTES * 0.9, indexSize: 1, storageSize: 1 } as never);
    usage.mockResolvedValueOnce({ credits: { usage: 21, limit: 25 } });

    const quota = await readQuota(media, now);
    expect(quota.warnings.map((warning) => warning.code)).toEqual(["database_size", "email_cap_reached", "media_credits", "jobs_stale"]);
    expect(warn).toHaveBeenCalledTimes(4);

    // The same warnings aren't logged again straight away, and usage isn't fetched again.
    await readQuota(media, now);
    expect(warn).toHaveBeenCalledTimes(4);
    expect(usage).toHaveBeenCalledTimes(1);
  });

  it("copes when Cloudinary usage fails", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => {});
    usage.mockRejectedValueOnce(new Error("rate limited"));
    expect((await readQuota(media)).media).toBeNull();
  });

  it("stops taking email slots at the cap, leaving the in-app notification", async () => {
    await EmailLogModel.create({ day: "2026-12-05", count: 89 });
    expect(await reserveDailyEmailSlot("2026-12-05")).toBe(true);
    expect(await reserveDailyEmailSlot("2026-12-05")).toBe(false);
  });

  it("refuses new upload signatures once the credits are used up", async () => {
    vi.spyOn(logger, "warn").mockImplementation(() => {});
    await seedUser({ clerkUserId: "clerk_artist", roles: ["artist"] });
    const headers = fakeAuth.authenticate("clerk_artist");
    usage.mockResolvedValueOnce({ credits: { usage: 25, limit: 25 } });
    await readQuota(media);
    const response = await request(app).post("/api/media/sign").set(headers).send({ purpose: "avatar", bytes: 100, mime: "image/jpeg" });
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ code: "unavailable", message: expect.stringContaining("add a link instead") });
    expect(response.headers["retry-after"]).toBe("30");
  });
});

describe("a database that is slow or away", () => {
  const away = () => Object.assign(new Error("connection <monitor> to 10.0.0.1:27017 timed out"), { name: "MongoNetworkTimeoutError" });
  const failing = () => vi.spyOn(UserModel, "findOne").mockImplementation(() => { throw away(); });

  it("answers RPC calls with a friendly 503 and Retry-After", async () => {
    const headers = fakeAuth.authenticate("clerk_away");
    failing();
    const response = await rpc("me", {}, headers);
    expect(response.status).toBe(503);
    expect(response.headers["retry-after"]).toBe("30");
    expect(response.body.error.code).toBe("unavailable");
    expect(response.body.requestId).toBeTruthy();
    expect(JSON.stringify(response.body)).not.toContain("10.0.0.1");
  });

  it("does the same outside the RPC route", async () => {
    const headers = fakeAuth.authenticate("clerk_away");
    failing();
    const response = await request(app).post("/api/media/sign").set(headers).send({ purpose: "avatar", bytes: 100, mime: "image/jpeg" });
    expect(response.status).toBe(503);
    expect(response.headers["retry-after"]).toBe("30");
    expect(response.body.code).toBe("unavailable");
  });
});

describe("maintenance mode", () => {
  it("refuses every kind of write and leaves reads working", async () => {
    await seedUser({ clerkUserId: "clerk_maint", roles: ["client"] });
    const headers = fakeAuth.authenticate("clerk_maint");
    env.MAINTENANCE_MODE = true;

    const write = await rpc("markAllRead", {}, headers);
    expect(write.status).toBe(503);
    expect(write.body.error).toMatchObject({ code: "maintenance", message: expect.stringContaining("maintenance") });
    expect(write.headers["retry-after"]).toBe("300");

    for (const path of ["/api/media/sign", "/payments/verify", "/webhooks/clerk", "/webhooks/razorpay", "/internal/jobs/run"]) {
      const response = await request(app).post(path).set(headers).set("x-cron-secret", CRON).send({});
      expect([path, response.status, response.body.code]).toEqual([path, 503, "maintenance"]);
    }

    expect((await rpc("me", {}, headers)).status).toBe(200);
    expect((await request(app).get("/health")).body.maintenance).toBe(true);
  });
});

describe("caching and retries", () => {
  it("serves the anonymous public profile for 60 seconds, then by ETag", async () => {
    const load = vi.spyOn(profiles, "getPublicArtist").mockResolvedValue({ artist: { slug: "asha" } } as never);
    const first = await request(app).get("/public/artists/asha");
    expect(first.status).toBe(200);
    expect(first.headers["cache-control"]).toBe("public, max-age=60");
    expect(first.headers.etag).toBeTruthy();
    const again = await request(app).get("/public/artists/asha").set("If-None-Match", first.headers.etag!);
    expect(again.status).toBe(304);
    expect(load).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledWith(null, { slug: "asha" });
  });

  it("retries only actions that change nothing", () => {
    const writes = IDEMPOTENT_RPC_ACTIONS.filter((name) => actionRegistry[name]?.write);
    // Cancelling an upload that is already cancelled does nothing.
    expect(writes).toEqual(["cancelMedia"]);
  });

  it("says when database operations run hot, once a minute at most", () => {
    let time = 1_000;
    const warn = vi.fn();
    const counter = createOpsCounter({ now: () => time, warn });
    for (let index = 0; index < 60; index += 1) counter.record();
    expect(warn).not.toHaveBeenCalled();
    counter.record();
    counter.record();
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith({ opsPerSecond: 61, threshold: 60 });
    time += 1_000;
    for (let index = 0; index < 70; index += 1) counter.record();
    expect(warn).toHaveBeenCalledOnce();
    expect(counter.peak()).toBe(70);
  });
});

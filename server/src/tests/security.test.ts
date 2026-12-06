/** One test (or more) per line of the checklist in docs/SECURITY.md. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import express from "express";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { Webhook } from "svix";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../app";
import { env } from "../config/env";
import { createLogger } from "../lib/logger";
import { CLERK_OPTIONS } from "../middleware/auth";
import { requestLogger } from "../middleware/requestLogger";
import { indexModels } from "../models";
import { ArtistProfileModel, BookingModel, WebhookEventModel } from "../models/Marketplace";
import { UserModel } from "../models/User";
import { renderNotificationEmail } from "../modules/notifications";
import { actionRegistry } from "../rpc/registry";
import { resetRpcRateLimitsForTests } from "../rpc/router";
import { HOUR, seedBooking, seedPair } from "./bookingFixtures";
import { clearCollections, createFakeAuthSession, seedUser } from "./helpers";

const fakeAuth = createFakeAuthSession();
const webhookSecret = `whsec_${Buffer.from("security-test-webhook-secret").toString("base64")}`;
const newApp = () => createApp({ authDependencies: fakeAuth.authDependencies, clerkWebhookSecret: webhookSecret, razorpayWebhookSecret: "razorpay-test-secret" });
let app = newApp();
let replicaSet: MongoMemoryReplSet;

type Headers = Record<string, string>;
const rpc = (headers: Headers, action: string, input: unknown) => request(app).post("/api/rpc").set(headers).send({ action, input });
const signedIn = async (clerkUserId: string, roles: string[] = ["artist", "client"]) => {
  await seedUser({ clerkUserId, roles });
  return fakeAuth.authenticate(clerkUserId);
};

beforeAll(async () => {
  replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-security-tests" });
  await Promise.all(indexModels.map((model) => model.init()));
}, 120_000);
beforeEach(async () => {
  app = newApp();
  resetRpcRateLimitsForTests();
  await clearCollections();
});
afterAll(async () => {
  await mongoose.disconnect();
  await replicaSet.stop();
});

/* 2. Mass assignment ------------------------------------------------- */

/**
 * Free-form on purpose. Each is checked by its own strict schema inside the handler (onboarding
 * steps), thrown away (advancePercent), or belongs to an action that does nothing yet.
 */
const OPEN_FIELDS = [
  "saveArtistOnboarding:input", "saveClientOnboarding:input", "saveOnboardingStep:data", "updateSettings:patch",
  "createService:advancePercent", "updateService:patch.advancePercent",
];

function walkSchema(schema: z.ZodType, visit: (node: any, path: string) => void): void {
  const walk = (node: any, path: string) => {
    if (!node || typeof node !== "object") return;
    visit(node, path);
    for (const [key, child] of Object.entries<any>(node.properties ?? {})) walk(child, path ? `${path}.${key}` : key);
    if (node.items) walk(node.items, `${path}[]`);
    for (const key of ["anyOf", "oneOf", "allOf"]) for (const child of node[key] ?? []) walk(child, path);
  };
  walk(z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }), "");
}

describe("mass assignment", () => {
  it("every object in every action input refuses unknown keys", () => {
    const loose: string[] = [];
    for (const action of Object.values(actionRegistry)) {
      walkSchema(action.input, (node, path) => {
        const untyped = !["type", "anyOf", "oneOf", "allOf", "const", "enum", "$ref"].some((key) => key in node);
        if (untyped || (node.type === "object" && node.additionalProperties !== false)) loose.push(`${action.name}:${path}`);
      });
    }
    expect([...new Set(loose)].filter((entry) => !OPEN_FIELDS.includes(entry))).toEqual([]);
  });

  const smuggled = { role: "admin", status: "active", price: 1, userId: "0".repeat(24), feeSnapshot: { clientTotalPaise: 1 }, ratingAvg: 5 };
  const writes: [string, Record<string, unknown>][] = [
    ["updateAccount", { name: "New name" }],
    ["addRole", { role: "artist" }],
    ["updateArtistProfile", { tagline: "Live music" }],
    ["createService", { title: "Set", category: "music-and-bands", basePricePaise: 50_000, unit: "per_event", durationMinutes: 60 }],
    ["cancelBooking", { bookingId: "0".repeat(24), reason: "" }],
    ["submitReview", { bookingId: "0".repeat(24), rating: 5, text: "Great" }],
    ["updateNotificationPrefs", { eventReminderEmail: false }],
  ];

  it.each(writes)("%s rejects role, status, price, userId, feeSnapshot and ratingAvg", async (action, input) => {
    const headers = await signedIn("mass-assignment");
    for (const [field, value] of Object.entries(smuggled)) {
      if (field in input) continue;
      resetRpcRateLimitsForTests();
      const response = await rpc(headers, action, { ...input, [field]: value });
      expect(response.status, `${action} + ${field}`).toBe(400);
      expect(response.body.error.code).toBe("invalid_input");
    }
    expect(await UserModel.findOne({ clerkUserId: "mass-assignment" }).lean()).toMatchObject({ status: "active", name: "Test User", roles: ["artist", "client"] });
  });

  it("rejects extra fields on the media and payment routes too", async () => {
    const headers = await signedIn("mass-assignment-routes");
    expect((await request(app).post("/api/media/sign").set(headers).send({ purpose: "avatar", bytes: 10, mime: "image/png", publicId: "mine" })).status).toBe(400);
    expect((await request(app).post("/payments/verify").set(headers).send({ orderId: "o", paymentId: "p", signature: "s", amount: 1 })).status).toBe(400);
  });
});

/* 3. NoSQL injection ------------------------------------------------- */

describe("NoSQL injection", () => {
  const operator = { $gt: "" };

  it("every id, slug and email an action takes must be a string", () => {
    const wrong: string[] = [];
    for (const action of Object.values(actionRegistry)) {
      walkSchema(action.input, (node, path) => {
        if (/(^|\.)(id|slug|email|[a-zA-Z]+Id)$/.test(path) && !["string", "boolean"].includes(node.type)) wrong.push(`${action.name}:${path}`);
      });
    }
    expect(wrong).toEqual([]);
  });

  it.each([
    ["getBooking", { id: operator }],
    ["getGig", { gigId: operator }],
    ["getPublicArtist", { slug: operator }],
    ["getPublicAvailability", { slug: operator, from: "2099-01-01", to: "2099-01-31" }],
    ["getPublicArtistProfile", { profileId: operator }],
    ["blockUser", { userId: operator }],
    ["report", { targetType: "user", targetId: operator, reason: "Spam", details: "" }],
    ["createSupportTicket", { subject: operator, category: "other", message: "A long enough message about a problem." }],
  ] as const)("%s rejects an operator where a string is expected", async (action, input) => {
    const response = await rpc(await signedIn("injection"), action, input);
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("invalid_input");
  });

  it("treats an operator that reaches a query as a literal value", async () => {
    await seedUser({ clerkUserId: "injection-target", email: "target@example.test" });
    expect(mongoose.get("sanitizeFilter")).toBe(true);
    await expect(UserModel.findOne({ email: operator as unknown as string }).exec()).rejects.toThrow(/Cast/);
    await expect(UserModel.find({ clerkUserId: { $ne: null } as unknown as string }).exec()).rejects.toThrow(/Cast/);
    await expect(UserModel.find({ $where: "true" } as object).setOptions({ strictQuery: "throw" }).exec()).rejects.toThrow();
  });

  it("can't be used as a webhook or session identifier", async () => {
    const response = await request(app).post("/api/rpc").set("authorization", 'Bearer {"$gt":""}').send({ action: "me", input: {} });
    expect(response.status).toBe(401);
  });
});

/* 4. XSS ------------------------------------------------------------- */

describe("email templates", () => {
  const render = (link: string) => renderNotificationEmail({
    title: '<script>alert("t")</script>', body: "<img src=x onerror=alert(1)> & friends", link, appUrl: "https://app.example.test", grievanceEmail: '"><b>x</b>',
  });

  it("escapes every value", () => {
    const { html } = render('/messages/"><script>');
    expect(html).not.toMatch(/<script|<img|<b>/);
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt; &amp; friends");
  });

  it.each(["//evil.example", "/\\evil.example", "/\t/evil.example", "https://evil.example", "javascript:alert(1)"])(
    "never links off the site: %j",
    (link) => {
      const { html, text } = render(link);
      expect(`${html}${text}`).not.toContain("evil.example");
      expect(html).not.toContain("javascript:");
    },
  );
});

/* 5. Authentication -------------------------------------------------- */

describe("authentication and CORS", () => {
  it("reads a token from the Authorization header only", async () => {
    // A provider that would accept anyone still isn't asked without a bearer header.
    const eager = createApp({ authDependencies: { ...fakeAuth.authDependencies, getSessionUserId: undefined } });
    const headers = await signedIn("header-only");
    const token = headers.Authorization.slice("Bearer ".length);
    for (const attempt of [
      request(eager).post("/api/rpc").set("cookie", `__session=${token}`),
      request(app).post(`/api/rpc?token=${token}&__session=${token}`),
      request(app).post("/api/rpc").set("cookie", `__session=${token}`),
      request(app).post("/api/rpc").set("authorization", token),
    ]) {
      expect((await attempt.send({ action: "me", input: {} })).status).toBe(401);
    }
    expect((await rpc(headers, "me", {})).status).toBe(200);
  });

  it("tells Clerk which sites a session token may come from", () => {
    expect(CLERK_OPTIONS.authorizedParties).toEqual(env.CORS_ORIGINS);
    expect(env.CORS_ORIGINS.length).toBeGreaterThan(0);
    expect(env.CORS_ORIGINS).not.toContain("*");
  });

  it("gives a listed origin CORS headers", async () => {
    const origin = env.CORS_ORIGINS[0]!;
    const response = await request(app).options("/api/rpc").set("origin", origin).set("access-control-request-method", "POST");
    expect(response.status).toBe(204);
    expect(response.headers["access-control-allow-origin"]).toBe(origin);
  });

  it.each(["https://evil.example", "null", `${env.CORS_ORIGINS[0]}.evil.example`])("gives %s no CORS headers and no data", async (origin) => {
    for (const attempt of [
      request(app).options("/api/rpc").set("origin", origin).set("access-control-request-method", "POST"),
      request(app).post("/api/rpc").set("origin", origin).send({ action: "snapshot", input: {} }),
    ]) {
      const response = await attempt;
      expect(response.status).toBe(403);
      expect(Object.keys(response.headers).filter((name) => name.startsWith("access-control-"))).toEqual([]);
      expect(response.body.data).toBeUndefined();
    }
  });
});

/* 6. Webhooks -------------------------------------------------------- */

describe("webhooks", () => {
  const send = (id: string, body: string, signedBody = body, at = new Date()) => request(app).post("/webhooks/clerk")
    .set("content-type", "application/json")
    .set({ "svix-id": id, "svix-timestamp": String(Math.floor(at.getTime() / 1_000)), "svix-signature": new Webhook(webhookSecret).sign(id, at, signedBody) })
    .send(body);
  const updated = (name: string) => JSON.stringify({ type: "user.updated", data: { id: "webhook-user", first_name: name } });

  it("checks the signature against the exact bytes received", async () => {
    await seedUser({ clerkUserId: "webhook-user", name: "Original" });
    // The same JSON with one space added is not what was signed.
    expect((await send("msg_raw", updated("Changed").replace(":", ": "), updated("Changed"))).status).toBe(400);
    expect((await send("msg_old", updated("Changed"), updated("Changed"), new Date(Date.now() - 60 * 60_000))).status).toBe(400);
    expect((await UserModel.findOne({ clerkUserId: "webhook-user" }).lean())!.name).toBe("Original");
    expect(await WebhookEventModel.countDocuments()).toBe(0);
  });

  it("applies a Clerk event once, so a replay can't bring old details back", async () => {
    await seedUser({ clerkUserId: "webhook-user", name: "Original" });
    expect((await send("msg_first", updated("First"))).status).toBe(200);
    expect((await send("msg_second", updated("Second"))).status).toBe(200);
    expect((await send("msg_first", updated("First"))).status).toBe(200);
    expect((await UserModel.findOne({ clerkUserId: "webhook-user" }).lean())!.name).toBe("Second");
    expect(await WebhookEventModel.countDocuments({ provider: "clerk" })).toBe(2);
  });

  it("refuses a wrong Razorpay signature", async () => {
    const response = await request(app).post("/webhooks/razorpay").set("content-type", "application/json")
      .set("x-razorpay-signature", "0".repeat(64)).set("x-razorpay-event-id", "evt_1").send("{}");
    expect(response.status).toBe(400);
    expect(await WebhookEventModel.countDocuments()).toBe(0);
  });
});

/* 7. Uploads and outbound requests ----------------------------------- */

const sourceRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const sourceFiles = (directory: string): string[] => readdirSync(directory).flatMap((name) => {
  const path = join(directory, name);
  if (statSync(path).isDirectory()) return name === "tests" ? [] : sourceFiles(path);
  return path.endsWith(".ts") ? [path] : [];
});

describe("uploads and outbound requests", () => {
  it.each(["image/svg+xml", "image/gif", "text/html", "IMAGE/SVG+XML"])("won't sign an upload of %s", async (mime) => {
    const headers = await signedIn("upload-mime", ["artist"]);
    expect((await request(app).post("/api/media/sign").set(headers).send({ purpose: "avatar", bytes: 100, mime })).status).toBe(400);
  });

  it("only the payment gateway fetches anything, so a user's link is never requested (no SSRF)", () => {
    const callers = sourceFiles(sourceRoot)
      .filter((path) => /\bfetch\(|\bhttps?\.(get|request)\(|from "(axios|undici|got|node-fetch)"/.test(readFileSync(path, "utf8")))
      .map((path) => relative(sourceRoot, path));
    expect(callers).toEqual(["modules/payments/gateway.ts"]);
  });

  it("won't take an avatar hosted anywhere the user likes", async () => {
    const headers = await signedIn("avatar-url");
    for (const avatarUrl of ["http://res.cloudinary.com/x/y.jpg", "https://tracker.example/pixel.png", "https://res.cloudinary.com.evil.example/a.jpg", "javascript:alert(1)", "not a url"]) {
      expect((await rpc(headers, "updateAccount", { avatarUrl })).status, avatarUrl).toBe(400);
    }
  });
});

/* 8. Rate limits ----------------------------------------------------- */

describe("rate limits", () => {
  const statuses = async (count: number, make: () => PromiseLike<{ status: number }>) => {
    const results: number[] = [];
    for (let index = 0; index < count; index += 1) results.push((await make()).status);
    return results;
  };

  it("limits media signing to 30 a minute per address", async () => {
    const results = await statuses(31, () => request(app).post("/api/media/sign").send({}));
    expect(results.slice(0, 30).every((status) => status === 401)).toBe(true);
    expect(results[30]).toBe(429);
  });

  it("limits the jobs endpoint to 10 a minute", async () => {
    const results = await statuses(11, () => request(app).post("/internal/jobs/run"));
    expect(results.slice(0, 10).every((status) => status === 401)).toBe(true);
    expect(results[10]).toBe(429);
  });

  it("limits the payment check to 30 a minute", async () => {
    const results = await statuses(31, () => request(app).post("/payments/verify").send({}));
    expect(results[30]).toBe(429);
  });

  it("caps account export and deletion per hour", async () => {
    const headers = await signedIn("export-limit");
    const results = await statuses(6, () => rpc(headers, "exportMyData", {}));
    expect(results).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it("is generous to webhooks, beyond the limit for everyone else", async () => {
    const results = await statuses(130, () => request(app).post("/webhooks/clerk").set("content-type", "application/json").send("{}"));
    expect(results).not.toContain(429);
    expect((await request(app).post("/webhooks/clerk")).headers["ratelimit-policy"]).toContain("q=600");
  });

  it("limits everyone else to 120 a minute per address", async () => {
    const results = await statuses(121, () => request(app).get("/health"));
    expect(results[120]).toBe(429);
  });
});

/* 9. Logs ------------------------------------------------------------ */

describe("log redaction", () => {
  const capture = () => {
    const stream = new PassThrough();
    let text = "";
    stream.on("data", (chunk) => { text += String(chunk); });
    return { stream, read: () => text };
  };
  const SECRETS = ["tok-secret", "cookie-secret", "sig-secret", "meera@upi-secret", "123456789012", "ABCDE1234F", "cron-secret-value"];

  it("censors tokens, cookies, signatures and payout details wherever they are put", () => {
    const { stream, read } = capture();
    const log = createLogger(stream);
    const fields = {
      authorization: "Bearer tok-secret", cookie: "cookie-secret", signature: "sig-secret",
      upiId: "meera@upi-secret", accountNumber: "123456789012", pan: "ABCDE1234F", "x-cron-secret": "cron-secret-value",
    };
    log.info(fields);
    log.info({ input: fields });
    log.info({ request: { headers: { ...fields, "x-razorpay-signature": "sig-secret", "svix-signature": "sig-secret" } } });
    for (const secret of SECRETS) expect(read()).not.toContain(secret);
    expect(read()).toContain("[REDACTED]");
  });

  it("logs a request without its headers, query string or body", async () => {
    const { stream, read } = capture();
    const server = express();
    server.use(requestLogger(createLogger(stream)));
    server.use(express.json());
    server.post("/pay", (_request, response) => { response.set("set-cookie", "id=cookie-secret").json({ ok: true }); });
    await request(server).post("/pay?token=tok-secret")
      .set("authorization", "Bearer tok-secret").set("cookie", "cookie-secret").set("x-razorpay-signature", "sig-secret")
      .set("x-cron-secret", "cron-secret-value").send({ upiId: "meera@upi-secret", pan: "ABCDE1234F" });
    expect(read()).toContain('"path":"/pay"');
    for (const secret of SECRETS) expect(read()).not.toContain(secret);
  });
});

/* 11. Errors --------------------------------------------------------- */

describe("error responses", () => {
  const assertClean = (body: unknown) => {
    expect(JSON.stringify(body)).not.toMatch(/\bat \S+ \(|node_modules|\/src\/|stack|Mongo|Cast to|[a-f\d]{24}(?![a-f\d-])/);
  };

  it("carry a request id that matches the response header, and nothing internal", async () => {
    const attempts = [
      request(app).get("/nowhere"),
      request(app).post("/api/rpc").set("content-type", "application/json").send("{not json"),
      request(app).post("/api/rpc").set("content-type", "application/json").send(JSON.stringify({ action: "x".repeat(200_000) })),
      request(app).post("/api/rpc").send({ action: "me", input: {} }),
      request(app).post("/api/rpc").send({ action: "getPublicArtist", input: { slug: "missing" } }),
    ];
    const expected = [404, 400, 413, 401, 404];
    for (const [index, attempt] of attempts.entries()) {
      const response = await attempt;
      expect(response.status).toBe(expected[index]);
      expect(response.body.requestId).toBe(response.headers["x-request-id"]);
      assertClean({ ...response.body, requestId: undefined });
    }
  });

  it("say nothing about an unexpected failure", async () => {
    const headers = await signedIn("broken", ["artist"]);
    const pair = await seedPair();
    await seedBooking(pair, "confirmed", new Date(Date.now() + HOUR));
    const original = BookingModel.aggregate;
    const failing = () => { throw new Error(`Cast to ObjectId failed for ${String(pair.profile._id)} at /src/secret.ts`); };
    BookingModel.aggregate = failing as unknown as typeof BookingModel.aggregate;
    try {
      const response = await rpc(headers, "getBooking", { id: String(pair.profile._id) });
      expect(response.status).toBe(500);
      expect(response.body.error).toEqual({ code: "internal_error", message: "Something went wrong. Please try again." });
      assertClean({ ...response.body, requestId: undefined });
    } finally {
      BookingModel.aggregate = original;
    }
    expect(await ArtistProfileModel.countDocuments()).toBe(1);
  });
});

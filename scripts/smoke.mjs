#!/usr/bin/env node
/**
 * API-level smoke test of the booking journey against a deployed (or local) Cultgig API.
 * No dependencies. Run `node scripts/smoke.mjs --help`.
 *
 * Never print a token, key, ticket or upload signature: everything shown goes through `safe()`.
 */
import { parseArgs } from "node:util";

const HELP = `Cultgig API smoke test

Usage:
  node scripts/smoke.mjs --target <api-url> --origin <web-url> [options]

Runs: health, sign-in, me, add roles, artist onboarding, publish, list gigs, apply (needs
--gig-id), send offer, client accepts, YOU pay in Razorpay TEST mode, booking confirmed, mark
completed, client confirms, payout visible. Prints a table of results and timings.

Options:
  --target <url>        API base URL, for example https://staging-api.example.com
  --origin <url>        The web app's address. It must be listed in the API's CORS_ORIGINS.
  --gig-id <id>         An open gig posted by the test client, with a date of today. The API cannot
                        create gigs yet, so without this "apply" is skipped and the offer is made
                        through a direct enquiry instead.
  --resume <bookingId>  Carry on from the payment wait for a booking from an earlier run.
  --wait-minutes <n>    How long to wait for the payment. Default 20.
  --keep-published      Leave the test artist's profile published. By default it is paused again.
  --help                Show this text.

Environment (all required):
  SMOKE_CLERK_SECRET_KEY       sk_test_... of the SAME Clerk development instance as the API
  SMOKE_CLERK_PUBLISHABLE_KEY  pk_test_... of that instance
  SMOKE_ARTIST_USER_ID         user_... of the test artist
  SMOKE_CLIENT_USER_ID         user_... of the test client (a different user)

Getting the test users and tokens:
  1. In the Clerk Dashboard, switch to the Development instance.
  2. Users > Create user. Make two, with addresses such as smoke-artist+clerk_test@example.com
     and smoke-client+clerk_test@example.com. Give each a password, so you can sign in as the
     client in a browser to pay. (Email codes for +clerk_test addresses are 424242.)
  3. Open each user and copy the User ID (user_...).
  4. Developers > API keys: copy the publishable and secret keys. Put the four values in your
     shell, not in a file that gets committed.
  You do not copy any token by hand. A Clerk session token lasts about 60 seconds, so the script
  signs in with a one-time ticket and requests a fresh token as it goes, sending --origin so the
  token carries the "azp" claim that the API requires.

Paying (step "wait for payment"):
  The script prints the booking address. Open it, sign in as the test client and pay with a
  Razorpay test method, for example UPI success@razorpay. The API must have test keys
  (rzp_test_) and its Razorpay webhook must reach it. The script stops if the key is not a test key.

Use it on staging or a local server only. It refuses live Clerk keys, so it cannot run against a
production API that uses a Clerk production instance. It creates a test profile, a booking and a
payment record that stay in that database. One full run per test artist per day: an accepted
booking holds the artist's date.

Exit code: 0 every step passed, 1 a step failed, 2 a step was skipped (the journey is not proven).`;

const SECRET = /(sk_(?:test|live)_\w+|eyJ[\w-]+\.[\w-]+\.[\w-]+|Bearer\s+\S+|(?:ticket|token|signature|__clerk_db_jwt)["']?\s*[=:]\s*["']?[\w.-]+)/gi;
const safe = (text) => String(text).replace(SECRET, "[hidden]");
const say = (text) => console.log(safe(text));

let options;
try {
  ({ values: options } = parseArgs({
    options: {
      target: { type: "string" },
      origin: { type: "string" },
      "gig-id": { type: "string" },
      resume: { type: "string" },
      "wait-minutes": { type: "string", default: "20" },
      "keep-published": { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  }));
} catch (error) {
  console.error(`${safe(error.message)}\nRun: node scripts/smoke.mjs --help`);
  process.exit(1);
}
if (options.help) {
  console.log(HELP);
  process.exit(0);
}

function stop(message) {
  console.error(`${safe(message)}\nRun: node scripts/smoke.mjs --help`);
  process.exit(1);
}

function webAddress(name, value) {
  if (!value) stop(`--${name} is required.`);
  let url;
  try { url = new URL(value); } catch { stop(`--${name} is not a valid URL.`); }
  const local = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) stop(`--${name} must use https (http is allowed for localhost only).`);
  return value.replace(/\/+$/, "");
}

const target = webAddress("target", options.target);
const origin = webAddress("origin", options.origin);
const waitMinutes = Number(options["wait-minutes"]);
if (!Number.isFinite(waitMinutes) || waitMinutes <= 0) stop("--wait-minutes must be a number above 0.");

const env = {};
for (const name of ["SMOKE_CLERK_SECRET_KEY", "SMOKE_CLERK_PUBLISHABLE_KEY", "SMOKE_ARTIST_USER_ID", "SMOKE_CLIENT_USER_ID"]) {
  env[name] = process.env[name]?.trim() || stop(`${name} is not set.`);
}
if (!env.SMOKE_CLERK_SECRET_KEY.startsWith("sk_test_")) stop("SMOKE_CLERK_SECRET_KEY must be a Clerk development key (sk_test_).");
if (!env.SMOKE_CLERK_PUBLISHABLE_KEY.startsWith("pk_test_")) stop("SMOKE_CLERK_PUBLISHABLE_KEY must be a Clerk development key (pk_test_).");
if (env.SMOKE_ARTIST_USER_ID === env.SMOKE_CLIENT_USER_ID) stop("The artist and the client must be different users.");

const clerkHost = Buffer.from(env.SMOKE_CLERK_PUBLISHABLE_KEY.slice("pk_test_".length), "base64").toString("utf8").replace(/\$$/, "");
if (!/^[a-z0-9.-]+$/i.test(clerkHost)) stop("SMOKE_CLERK_PUBLISHABLE_KEY could not be read.");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* HTTP ---------------------------------------------------------------- */

async function http(url, init = {}) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(90_000), redirect: "error" });
  const body = await response.json().catch(() => null);
  return { response, body };
}

function clerkError(what, { response, body }) {
  const reason = body?.errors?.[0]?.long_message ?? body?.errors?.[0]?.message ?? "no reason given";
  return new Error(`${what} failed (${response.status}): ${reason}`);
}

/** Signs in as one test user and hands out a session token that is never more than 40s old. */
function clerkSession(userId) {
  let devBrowser = "";
  let sessionId = "";
  let token = "";
  let tokenAt = 0;

  async function frontend(path, form) {
    const url = new URL(`https://${clerkHost}/v1/${path}`);
    if (devBrowser) url.searchParams.set("__clerk_db_jwt", devBrowser);
    const result = await http(url, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(form ?? {}).toString(),
    });
    devBrowser = result.response.headers.get("clerk-db-jwt") ?? devBrowser;
    if (!result.response.ok) throw clerkError(`Clerk ${path.split("/")[0]}`, result);
    return result.body;
  }

  async function signIn() {
    const ticket = await http("https://api.clerk.com/v1/sign_in_tokens", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.SMOKE_CLERK_SECRET_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: userId, expires_in_seconds: 300 }),
    });
    if (!ticket.response.ok) throw clerkError("Creating the sign-in ticket", ticket);
    const browser = await frontend("dev_browser");
    devBrowser = browser?.token ?? browser?.id ?? devBrowser;
    const attempt = await frontend("client/sign_ins", { strategy: "ticket", ticket: ticket.body.token });
    sessionId = attempt?.response?.created_session_id ?? "";
    if (!sessionId) throw new Error(`Clerk did not create a session (status: ${attempt?.response?.status ?? "unknown"}).`);
  }

  return {
    async token(fresh = false) {
      if (!sessionId) await signIn();
      if (fresh || Date.now() - tokenAt > 40_000) {
        token = (await frontend(`client/sessions/${sessionId}/tokens`))?.jwt ?? "";
        if (!token) throw new Error("Clerk returned no session token.");
        tokenAt = Date.now();
      }
      return token;
    },
  };
}

const artist = clerkSession(env.SMOKE_ARTIST_USER_ID);
const client = clerkSession(env.SMOKE_CLIENT_USER_ID);

async function api(path, who, payload) {
  for (let attempt = 1; ; attempt += 1) {
    const result = await http(`${target}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${await who.token()}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (result.response.status === 429 && attempt < 3) {
      say("  rate limited, waiting a minute");
      await sleep(61_000);
      continue;
    }
    if (!result.response.ok || !result.body?.ok) {
      const error = result.body?.error;
      const hint = result.response.status === 401 ? " Check that the keys belong to the API's Clerk instance and that --origin is in CORS_ORIGINS." : "";
      throw new Error(`${result.response.status} ${error?.code ?? ""}: ${error?.message ?? "no message"}${hint}`);
    }
    return result.body.data;
  }
}

const rpc = (who, action, input = {}) => api("/api/rpc", who, { action, input });

/* Steps --------------------------------------------------------------- */

const results = [];
let failed = false;

class Skip extends Error {}

/** After a failure the remaining steps are listed as not run, because they depend on it. */
async function step(name, work) {
  if (failed) {
    results.push({ name, outcome: "NOT RUN", ms: 0, note: "" });
    return;
  }
  const started = Date.now();
  say(`- ${name}`);
  try {
    const note = (await work()) ?? "";
    results.push({ name, outcome: "PASS", ms: Date.now() - started, note });
  } catch (error) {
    const skipped = error instanceof Skip;
    if (!skipped) failed = true;
    const cause = error.cause?.code ? ` (${error.cause.code})` : "";
    results.push({ name, outcome: skipped ? "SKIP" : "FAIL", ms: Date.now() - started, note: `${error.message}${cause}` });
  }
}

function report() {
  const width = Math.max(...results.map((row) => row.name.length), 4);
  say(`\n${"Step".padEnd(width)}  Result   Time     Note`);
  say(`${"-".repeat(width)}  -------  -------  ----`);
  for (const row of results) {
    say(`${row.name.padEnd(width)}  ${row.outcome.padEnd(7)}  ${`${(row.ms / 1000).toFixed(1)}s`.padStart(7)}  ${row.note}`);
  }
  const count = (outcome) => results.filter((row) => row.outcome === outcome).length;
  say(`\n${count("PASS")} passed, ${count("FAIL")} failed, ${count("SKIP")} skipped, ${count("NOT RUN")} not run.`);
  process.exitCode = count("FAIL") ? 1 : count("SKIP") ? 2 : 0;
}

/** Date and time in India, a few minutes from now, so the event can be completed in this run. */
function soon(minutes) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(Date.now() + minutes * 60_000)).map((part) => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

const startsAt = (booking) => new Date(`${booking.eventDate}T${booking.eventTime || "00:00"}:00+05:30`).getTime();

const TINY_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpOnQAAAABJRU5ErkJggg==", "base64");

async function uploadAvatar() {
  const signed = await api("/api/media/sign", artist, { purpose: "avatar", bytes: TINY_PNG.length, mime: "image/png" });
  const form = new FormData();
  for (const [key, value] of Object.entries(signed.params)) form.append(key, String(value));
  form.append("api_key", signed.apiKey);
  form.append("signature", signed.signature);
  form.append("file", new Blob([TINY_PNG], { type: "image/png" }), "smoke.png");
  const upload = await http(signed.uploadUrl, { method: "POST", body: form });
  if (!upload.response.ok) throw new Error(`Cloudinary refused the upload (${upload.response.status}): ${upload.body?.error?.message ?? "no message"}`);
  const asset = await rpc(artist, "confirmMedia", { publicId: signed.params.public_id });
  return { publicId: asset.publicId, url: asset.url, bytes: asset.bytes };
}

const AMOUNT_PAISE = 10_000; // ₹100
const saveStep = (number, data) => rpc(artist, "saveOnboardingStep", { step: number, data });

let artistProfileId = "";
let conversationId = "";
let offer = null;
let bookingId = options.resume ?? "";

async function prepare() {
  await step("add artist role", async () => { await rpc(artist, "addRole", { role: "artist" }); });
  await step("add client role", async () => { await rpc(client, "addRole", { role: "client" }); });

  await step("onboarding: basics", async () => {
    await saveStep(2, { displayName: "Smoke Test Artist (do not book)", primaryCategory: "photography-and-videography", city: "Mumbai", state: "Maharashtra" });
  });
  await step("onboarding: questions", async () => {
    await saveStep(3, {
      workStyle: "solo", monthlyBookings: "just_starting", eventSpecialties: ["wedding"], typicalPriceBand: "5k_to_15k",
      bookingStyle: "both", travelPreference: "my_city_only", replySpeed: "same_day", goal: "more_bookings",
      styles: ["candid"], deliverables: "edited_only", deliveryTime: "within_7_days",
    });
  });
  await step("onboarding: photo", async () => {
    const progress = await rpc(artist, "getOnboarding");
    if (progress.profile.avatar.url) return "already has a photo";
    await saveStep(4, { avatar: await uploadAvatar() });
    return "uploaded through Cloudinary";
  });
  await step("onboarding: profile", async () => {
    await saveStep(5, {
      tagline: "Automated smoke test profile",
      bio: "This profile belongs to an automated smoke test. It is not a real artist, so please do not contact or book it.",
      languages: ["English"], experienceYears: 1, socials: { instagram: "", youtube: "", website: "" },
    });
  });
  await step("onboarding: service", async () => {
    await saveStep(6, { services: [{
      title: "Smoke test service", category: "photography-and-videography", description: "Automated test. Do not book.",
      basePricePaise: AMOUNT_PAISE, unit: "per_event", inclusions: [], addOns: [], travelFeePaise: 0,
    }] });
  });
  await step("onboarding: availability", async () => {
    await saveStep(7, { weekly: Array.from({ length: 7 }, (_, day) => ({ day, available: true })), leadTimeDays: 0, maxBookingsPerDay: 20 });
  });
  await step("onboarding: terms", async () => {
    await saveStep(8, { termsAccepted: true, privacyAccepted: true, artistAgreementAccepted: true, adultConfirmed: true });
  });
  await step("portfolio: 3 links", async () => {
    const have = (await rpc(artist, "listMyPortfolio")).length;
    for (let number = have + 1; number <= 3; number += 1) {
      await rpc(artist, "addPortfolioItem", { kind: "link", url: `https://vimeo.com/${number}`, title: `Smoke test ${number}`, caption: "", ownershipConfirmed: true });
    }
    return have >= 3 ? "already there" : "";
  });
  await step("publish profile", async () => {
    await rpc(artist, "completeOnboarding");
    await rpc(artist, "publishProfile");
    artistProfileId = (await rpc(artist, "getMyArtistProfile")).id;
  });

  await step("list gigs", async () => {
    const page = await rpc(artist, "listOpenGigs", {});
    return `${page.items.length} open gig(s) on the first page`;
  });

  await step("apply to gig", async () => {
    if (!options["gig-id"]) throw new Skip("no --gig-id: the API cannot create gigs yet");
    const application = await rpc(artist, "applyToGig", {
      gigId: options["gig-id"], quotePaise: AMOUNT_PAISE,
      coverNote: `Automated smoke test application ${Date.now()}. Please do not accept it.`,
    });
    conversationId = application.conversationId;
  });

  await step("send offer", async () => {
    const send = (who, message) => rpc(who, "sendOffer", { conversationId, amountPaise: AMOUNT_PAISE, message, validityHours: 24 });
    if (conversationId) {
      // The application is the artist's first offer, so the client must counter before the artist can send another.
      await send(client, "Smoke test counter-offer.");
    } else {
      const when = soon(5);
      conversationId = await rpc(client, "createInquiry", {
        artistProfileId,
        inquiry: { eventTitle: "SMOKE TEST booking", eventType: "wedding", eventDate: when.date, eventTime: when.time, city: "Mumbai", venue: "", duration: "", requirements: "", estimatedBudgetInr: null },
        message: "Automated smoke test enquiry. Please ignore.",
      });
    }
    offer = await send(artist, "Smoke test offer.");
    return options["gig-id"] ? "" : "through a direct enquiry";
  });

  await step("client accepts offer", async () => {
    bookingId = await rpc(client, "acceptOffer", { offerId: offer.offerId, version: offer.version });
    return `booking ${bookingId}`;
  });
}

async function finish() {
  await step("payment order (test mode)", async () => {
    const booking = await rpc(client, "getBooking", { id: bookingId });
    if (booking.status !== "awaiting_payment") return `already ${booking.status}`;
    const order = await rpc(client, "createPaymentOrder", { bookingId });
    if (!order.keyId.startsWith("rzp_test_")) throw new Error("The API is not using Razorpay TEST keys. Do not pay. Stopping.");
    return `₹${order.amountPaise / 100} to pay`;
  });

  await step("wait for payment", async () => {
    const deadline = Date.now() + waitMinutes * 60_000;
    let asked = false;
    for (;;) {
      const booking = await rpc(client, "getBooking", { id: bookingId });
      if (booking.status !== "awaiting_payment") {
        if (booking.status === "cancelled") throw new Error("The booking was cancelled.");
        return "";
      }
      if (!asked) {
        say(`\n  >> Pay now, signed in as the test client: ${origin}/bookings/${bookingId}`);
        say(`  >> Waiting up to ${waitMinutes} minutes. To carry on later: --resume ${bookingId}\n`);
        asked = true;
      }
      if (Date.now() > deadline) throw new Error(`Not paid in time. Carry on with --resume ${bookingId}`);
      await sleep(10_000);
    }
  });

  await step("booking confirmed", async () => {
    const booking = await rpc(artist, "getBooking", { id: bookingId });
    if (!["confirmed", "in_progress", "completion_pending", "completed"].includes(booking.status) || booking.paymentStatus !== "paid") {
      throw new Error(`Status is ${booking.status}, payment is ${booking.paymentStatus}.`);
    }
  });

  await step("mark completed", async () => {
    const booking = await rpc(artist, "getBooking", { id: bookingId });
    if (booking.status === "completed" || booking.status === "completion_pending") return `already ${booking.status}`;
    const early = startsAt(booking) - Date.now() + 5_000;
    if (early > 15 * 60_000) throw new Skip(`the event is on ${booking.eventDate}; resume after it starts`);
    if (early > 0) {
      say(`  waiting ${Math.ceil(early / 1000)}s for the event start time`);
      await sleep(early);
    }
    await rpc(artist, "markEventCompleted", { id: bookingId });
  });

  const completionSkipped = results.at(-1)?.outcome === "SKIP";

  await step("client confirms completion", async () => {
    if (completionSkipped) throw new Skip("not marked completed yet");
    const booking = await rpc(client, "getBooking", { id: bookingId });
    if (booking.status === "completed") return "already completed";
    await rpc(client, "transitionBooking", { bookingId, to: "completed" });
  });

  await step("payout visible", async () => {
    const { items } = await rpc(artist, "listEarnings", {});
    const row = items.find((item) => item.bookingId === bookingId);
    if (!row) throw new Error("No payout for this booking in the artist's earnings.");
    return `₹${row.receivePaise / 100}, ${row.status}`;
  });
}

async function main() {
  say(`Smoke test against ${target}\n`);
  await step("API health", async () => {
    const { response, body } = await http(`${target}/health`);
    if (!response.ok || !body?.ok) throw new Error(`GET /health answered ${response.status}.`);
    if (body.maintenance) throw new Error("The API is in maintenance mode.");
  });
  await step("sign in test users", async () => {
    await artist.token();
    await client.token();
  });
  await step("me", async () => {
    await rpc(artist, "me");
    await rpc(client, "me");
  });

  if (!options.resume) await prepare();
  await finish();

  // Tidy up even after a failure, so a test profile is not left public.
  if (!options["keep-published"] && artistProfileId) {
    const failedBefore = failed;
    failed = false;
    await step("tidy up: pause test profile", async () => { await rpc(artist, "unpublishProfile"); });
    failed ||= failedBefore;
  }
  report();
}

main().catch((error) => {
  console.error(safe(error.message));
  process.exitCode = 1;
});

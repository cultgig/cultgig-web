import mongoose from "mongoose";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { env } from "../config/env";
import {
  ApplicationModel,
  ArtistProfileModel,
  BookingModel,
  EmailDeliveryModel,
  GigModel,
  NotificationModel,
  OfferModel,
  RefundModel,
  SupportTicketModel,
} from "../models/Marketplace";
import { UserModel } from "../models/User";
import { setNotificationEmailAutoDispatchForTests } from "../modules/notifications";
import { HOUR, seedBooking, seedPair } from "./bookingFixtures";
import { clearCollections, createFakeAuthSession, seedUser, startTestDatabase, stopTestDatabase } from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });
const rpc = (clerkUserId: string, action: string, input: unknown = {}) =>
  request(app).post("/api/rpc").set(fakeAuth.authenticate(clerkUserId)).send({ action, input });
const future = (hours: number) => new Date(Date.now() + hours * HOUR);
const previousAdmins = env.ADMIN_USER_IDS;

beforeAll(async () => {
  await startTestDatabase();
  setNotificationEmailAutoDispatchForTests(true);
});
afterAll(async () => {
  env.ADMIN_USER_IDS = previousAdmins;
  setNotificationEmailAutoDispatchForTests(false);
  await stopTestDatabase();
});
beforeEach(async () => {
  await clearCollections();
  env.ADMIN_USER_IDS = [];
});

describe("requestDeactivation", () => {
  it.each(["awaiting_payment", "confirmed", "in_progress", "completion_pending", "disputed"] as const)(
    "is blocked while a booking is %s, and names the booking",
    async (status) => {
      const pair = await seedPair();
      const booking = await seedBooking(pair, status, future(72));
      const response = await rpc(pair.client.clerkUserId, "requestDeactivation");
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("conflict");
      expect(response.body.error.message).toContain(`#${String(booking._id).slice(-6).toUpperCase()}`);
      expect((await UserModel.findById(pair.client._id).lean())?.status).toBe("active");
    },
  );

  it("is blocked by an open refund", async () => {
    const pair = await seedPair();
    const booking = await seedBooking(pair, "cancelled", future(72));
    await RefundModel.create({ bookingId: booking._id, paymentId: new mongoose.Types.ObjectId(), amountPaise: 100_000, reason: "Cancelled", status: "pending" });
    const response = await rpc(pair.client.clerkUserId, "requestDeactivation");
    expect(response.status).toBe(409);
    expect(response.body.error.message).toMatch(/refund for booking/);
  });

  it("is not blocked by finished, cancelled or still-negotiating bookings", async () => {
    const pair = await seedPair();
    await seedBooking(pair, "completed", future(-72));
    await seedBooking(pair, "cancelled", future(72));
    await seedBooking(pair, "negotiating", future(96));
    const response = await rpc(pair.client.clerkUserId, "requestDeactivation");
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ deactivated: true });
  });

  it("closes the client's gigs, tells applicants, withdraws pending offers and keeps the records", async () => {
    const pair = await seedPair();
    const gig = await GigModel.create({
      clientId: pair.client._id, title: "Sangeet night", category: "music-and-bands", description: "A live set for a sangeet.",
      city: "Mumbai", venueType: "indoor", eventDate: "2099-01-15", startTime: "18:00", durationHours: 3,
      budgetMinPaise: 500_000, budgetMaxPaise: 5_000_000, status: "open", expiresAt: future(240),
    });
    const application = await ApplicationModel.create({ gigId: gig._id, artistId: pair.profile._id, quotePaise: 200_000, status: "submitted" });
    const negotiating = await seedBooking(pair, "negotiating", future(96));
    const offer = await OfferModel.create({ bookingId: negotiating._id, version: 1, fromRole: "client", amountPaise: 150_000, status: "pending", expiresAt: future(24) });
    const done = await seedBooking(pair, "completed", future(-72));

    const response = await rpc(pair.client.clerkUserId, "requestDeactivation");
    expect(response.status).toBe(200);

    expect((await GigModel.findById(gig._id).lean())?.status).toBe("closed");
    expect((await ApplicationModel.findById(application._id).lean())?.status).toBe("declined");
    expect((await OfferModel.findById(offer._id).lean())?.status).toBe("withdrawn");
    expect(await NotificationModel.countDocuments({ userId: pair.artist._id, title: "A gig you applied to was closed" })).toBe(1);
    expect(await NotificationModel.countDocuments({ userId: pair.client._id, title: "Your account is deactivated" })).toBe(1);
    const user = await UserModel.findById(pair.client._id).lean<{ status: string; email: string; deactivatedAt: Date }>();
    expect(user?.status).toBe("deactivated");
    expect(user?.email).toBe(pair.client.email);
    expect(await BookingModel.exists({ _id: done._id })).toBeTruthy();

    // Signed out for good: the session no longer works.
    const after = await rpc(pair.client.clerkUserId, "me");
    expect(after.status).toBe(403);
  });

  it("pauses an artist's profile when an artist deactivates", async () => {
    const pair = await seedPair();
    expect((await rpc(pair.artist.clerkUserId, "requestDeactivation")).status).toBe(200);
    expect((await ArtistProfileModel.findById(pair.profile._id).lean())?.status).toBe("paused");
  });

  it("needs a signed-in account", async () => {
    expect((await request(app).post("/api/rpc").send({ action: "requestDeactivation", input: {} })).status).toBe(401);
  });
});

describe("updateSettings", () => {
  it("saves notification, marketing and discovery settings, with marketing off by default", async () => {
    const user = await seedUser({ clerkUserId: "settings-client", roles: ["client"] });
    expect((await UserModel.findById(user._id).lean<{ marketingEmails: boolean }>())?.marketingEmails).toBe(false);
    const saved = await rpc("settings-client", "updateSettings", {
      patch: {
        notifications: { eventReminderEmail: false },
        marketingEmails: true,
        discovery: { city: "Pune", categories: ["music-and-bands", "mehendi-artists"] },
      },
    });
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({
      notifications: { eventReminderEmail: false, emailCritical: true, inApp: true },
      marketingEmails: true,
      discovery: { city: "Pune", categories: ["music-and-bands", "mehendi-artists"] },
    });
    const stored = await UserModel.findById(user._id).lean<any>();
    expect(stored.clientProfile).toMatchObject({ city: "Pune", state: "Maharashtra" });
  });

  it("validates discovery defaults like onboarding does", async () => {
    await seedUser({ clerkUserId: "settings-validate", roles: ["client"] });
    const bad = [
      { city: "Pune", categories: ["a", "b"] },
      { city: "Pune", categories: ["music-and-bands", "singers-and-vocalists", "mehendi-artists", "tattoo-artists"] },
      { city: "Other", cityOther: "R2", state: "Gujarat", categories: [] },
      { city: "Other", cityOther: "Rajkot", categories: [] },
      { city: "Atlantis", categories: [] },
    ];
    for (const discovery of bad) {
      expect((await rpc("settings-validate", "updateSettings", { patch: { discovery } })).status, JSON.stringify(discovery)).toBe(400);
    }
    const ok = await rpc("settings-validate", "updateSettings", { patch: { discovery: { city: "Other", cityOther: "Rajkot", state: "Gujarat", categories: [] } } });
    expect(ok.body.data.discovery.city).toBe("Rajkot");
  });

  it("refuses discovery defaults for an artist-only account", async () => {
    await seedUser({ clerkUserId: "settings-artist", roles: ["artist"] });
    const response = await rpc("settings-artist", "updateSettings", { patch: { discovery: { city: "Pune", categories: [] } } });
    expect(response.status).toBe(403);
  });

  it("cannot be used to change roles, status, strikes, consents or payout data", async () => {
    const user = await seedUser({ clerkUserId: "settings-escalate", roles: ["client"] });
    const attempts = [
      { roles: ["client", "artist"] },
      { activeRole: "artist" },
      { status: "active" },
      { strikes: 0 },
      { isAdmin: true },
      { consents: { termsVersion: "x" } },
      { payout: { upiId: "me@upi" } },
      { payoutMethod: { kind: "upi" } },
      { email: "other@example.test" },
      { notifications: { roles: ["artist"] } },
      { notifications: { inApp: "yes" } },
      { "roles.0": "artist" },
      { $set: { roles: ["artist"] } },
    ];
    for (const patch of attempts) {
      const response = await rpc("settings-escalate", "updateSettings", { patch });
      expect(response.status, JSON.stringify(patch)).toBe(400);
      expect(response.body.error.code).toBe("invalid_input");
    }
    const stored = await UserModel.findById(user._id).lean<any>();
    expect(stored.roles).toEqual(["client"]);
    expect(stored.status).toBe("active");
    expect(stored.strikes).toBe(0);
    expect(stored.email).toBe(user.email);
    expect(stored.marketingEmails).toBe(false);
  });

  it("needs a signed-in account", async () => {
    expect((await request(app).post("/api/rpc").send({ action: "updateSettings", input: { patch: {} } })).status).toBe(401);
  });
});

describe("createSupportTicket", () => {
  const valid = { subject: "Refund has not arrived", category: "payment", message: "I cancelled last week and the refund is still missing." };

  it("stores the ticket, tells admins in-app and queues one email each", async () => {
    const admin = await seedUser({ clerkUserId: "staff-1", email: "staff@example.test", roles: ["client"] });
    env.ADMIN_USER_IDS = ["staff-1"];
    const user = await seedUser({ clerkUserId: "support-client", roles: ["client"] });
    const response = await rpc("support-client", "createSupportTicket", valid);
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ subject: valid.subject, category: "payment", status: "open", masked: false });
    const stored = await SupportTicketModel.findOne({ userId: user._id }).lean<any>();
    expect(stored).toMatchObject({ role: "client", subject: valid.subject, status: "open" });
    expect(await NotificationModel.countDocuments({ userId: admin._id, type: "support_ticket" })).toBe(1);
    expect(await EmailDeliveryModel.countDocuments({})).toBe(1);
  });

  it("checks the field limits", async () => {
    await seedUser({ clerkUserId: "support-limits", roles: ["client"] });
    const cases: Record<string, unknown>[] = [
      { ...valid, subject: "Hey" },
      { ...valid, subject: "x".repeat(121) },
      { ...valid, message: "Too short" },
      { ...valid, message: "x".repeat(2001) },
      { ...valid, category: "complaint" },
      { ...valid, bookingId: "not-an-id" },
      { ...valid, userId: "someone-else" },
    ];
    for (const input of cases) expect((await rpc("support-limits", "createSupportTicket", input)).status).toBe(400);
    expect(await SupportTicketModel.countDocuments({})).toBe(0);
  });

  it("limits each person to 5 a day, separately for each person", async () => {
    await seedUser({ clerkUserId: "support-spam", roles: ["client"] });
    await seedUser({ clerkUserId: "support-other", roles: ["client"] });
    for (let n = 0; n < 5; n += 1) expect((await rpc("support-spam", "createSupportTicket", valid)).status).toBe(200);
    const sixth = await rpc("support-spam", "createSupportTicket", valid);
    expect(sixth.status).toBe(429);
    expect(sixth.body.error.code).toBe("rate_limited");
    expect(await SupportTicketModel.countDocuments({})).toBe(5);
    expect((await rpc("support-other", "createSupportTicket", valid)).status).toBe(200);
  });

  it("applies contact masking to the stored text", async () => {
    await seedUser({ clerkUserId: "support-mask", roles: ["client"] });
    const response = await rpc("support-mask", "createSupportTicket", {
      ...valid,
      message: "Please call me on +91 98765 43210 or write to asha@example.com about the refund.",
    });
    expect(response.status).toBe(200);
    expect(response.body.data.masked).toBe(true);
    const stored = await SupportTicketModel.findOne({}).lean<any>();
    expect(stored.message).not.toMatch(/98765|asha@example/);
    expect(stored.message).toContain("hidden");
    expect(stored.masked).toBe(true);
  });

  it("only accepts a booking the person is part of", async () => {
    const pair = await seedPair();
    const stranger = await seedUser({ clerkUserId: "support-stranger", roles: ["client"] });
    const booking = await seedBooking(pair, "confirmed", future(72));
    const refused = await rpc(stranger.clerkUserId, "createSupportTicket", { ...valid, bookingId: String(booking._id) });
    expect(refused.status).toBe(404);
    const accepted = await rpc(pair.client.clerkUserId, "createSupportTicket", { ...valid, bookingId: String(booking._id) });
    expect(accepted.status).toBe(200);
  });

  it("needs a signed-in account", async () => {
    expect((await request(app).post("/api/rpc").send({ action: "createSupportTicket", input: valid })).status).toBe(401);
  });
});

describe("support queue", () => {
  it("is for admins only", async () => {
    await seedUser({ clerkUserId: "staff-1", email: "staff@example.test", roles: ["client"] });
    await seedUser({ clerkUserId: "regular", roles: ["client", "artist"] });
    env.ADMIN_USER_IDS = ["staff-1"];
    const ticket = await SupportTicketModel.create({
      userId: new mongoose.Types.ObjectId(), role: "client", subject: "Something is off", category: "bug",
      message: "The page keeps failing for me on mobile.",
    });
    for (const [action, input] of [
      ["adminListSupportTickets", {}],
      ["adminSetSupportTicketStatus", { ticketId: String(ticket._id), status: "resolved" }],
    ] as const) {
      expect((await rpc("regular", action, input)).status).toBe(403);
      expect((await request(app).post("/api/rpc").send({ action, input })).status).toBe(401);
    }
    expect((await SupportTicketModel.findById(ticket._id).lean<any>()).status).toBe("open");
  });

  it("lists open tickets with the requester's email and lets staff move them along", async () => {
    await seedUser({ clerkUserId: "staff-1", email: "staff@example.test", roles: ["client"] });
    env.ADMIN_USER_IDS = ["staff-1"];
    const requester = await seedUser({ clerkUserId: "asker", email: "asker@example.test", name: "Asha Rao", roles: ["client"] });
    await rpc("asker", "createSupportTicket", { subject: "Cannot pay for booking", category: "payment", message: "The payment page shows an error after I enter the code." });
    const listed = await rpc("staff-1", "adminListSupportTickets", {});
    expect(listed.status).toBe(200);
    expect(listed.body.data.items).toHaveLength(1);
    expect(listed.body.data.items[0]).toMatchObject({ userEmail: requester.email, userName: "Asha Rao", subject: "Cannot pay for booking", status: "open" });
    const id = listed.body.data.items[0].ticketId;
    expect((await rpc("staff-1", "adminSetSupportTicketStatus", { ticketId: id, status: "resolved" })).status).toBe(200);
    expect((await rpc("staff-1", "adminListSupportTickets", {})).body.data.items).toHaveLength(0);
    expect((await rpc("staff-1", "adminListSupportTickets", { status: "resolved" })).body.data.items).toHaveLength(1);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ArtistProfileModel,
  BookingModel,
  EmailDeliveryModel,
  EmailLogModel,
  GigModel,
  NotificationModel,
} from "../models/Marketplace";
import {
  notify,
  listNotifications,
  markNotificationRead,
  processPendingNotificationEmails,
  queueDailyGigMatchDigests,
  queueDueEventReminders,
  renderNotificationEmail,
  reserveDailyEmailSlot,
  setNotificationEmailAutoDispatchForTests,
  setNotificationEmailSenderForTests,
  updateNotificationPrefs,
} from "../modules/notifications";
import type { AuthenticatedUser } from "../middleware/auth";
import {
  clearCollections,
  seedUser,
  startTestDatabase,
  stopTestDatabase,
} from "./helpers";

describe("notifications", () => {
  beforeAll(startTestDatabase);
  beforeEach(async () => {
    setNotificationEmailAutoDispatchForTests(true);
    setNotificationEmailSenderForTests(null);
    await clearCollections();
  });
  afterAll(async () => {
    setNotificationEmailAutoDispatchForTests(false);
    setNotificationEmailSenderForTests(null);
    await stopTestDatabase();
  });

  it("deduplicates in-app notifications by recipient and key", async () => {
    const user = await seedUser({ clerkUserId: "notification-dedupe" });
    const input = {
      userId: String(user._id),
      type: "application" as const,
      title: "Application received",
      body: "A new application arrived.",
      dedupeKey: "application-1",
    };

    const first = await notify(input);
    const second = await notify(input);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(await NotificationModel.countDocuments({ userId: user._id })).toBe(1);
  });

  it("lists only the caller's notifications and prevents cross-account read access", async () => {
    const [owner, other] = await Promise.all([
      seedUser({ clerkUserId: "notification-owner" }),
      seedUser({ clerkUserId: "notification-other" }),
    ]);
    const ownerActor: AuthenticatedUser = {
      id: String(owner._id),
      clerkUserId: owner.clerkUserId,
      roles: ["client"],
      activeRole: "client",
      status: "active",
      isAdmin: false,
    };
    const otherActor: AuthenticatedUser = {
      ...ownerActor,
      id: String(other._id),
      clerkUserId: other.clerkUserId,
    };
    const ownNotification = await notify({
      userId: String(owner._id),
      type: "message",
      title: "Your message",
      body: "A private notification.",
    });
    const otherNotification = await notify({
      userId: String(other._id),
      type: "message",
      title: "Other message",
      body: "Not visible to the owner.",
    });

    expect(await listNotifications(ownerActor)).toHaveLength(1);
    await expect(markNotificationRead(otherActor, ownNotification.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(markNotificationRead(ownerActor, otherNotification.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(markNotificationRead(ownerActor, ownNotification.id)).resolves.toEqual({ marked: true });
  });

  it("maps client notification types to the right inbox sections and keeps them in-app", async () => {
    const user = await seedUser({ clerkUserId: "client-notification-types", roles: ["client"] });
    const actor: AuthenticatedUser = {
      id: String(user._id),
      clerkUserId: user.clerkUserId,
      roles: ["client"],
      activeRole: "client",
      status: "active",
      isAdmin: false,
    };
    const entries = [
      { type: "application_received", kind: "application", path: "/client/gigs/gig-1" },
      { type: "payment_confirmed", kind: "payment", path: "/client/payments/booking-1/receipt" },
      { type: "gig_expiring", kind: "reminder", path: "/client/gigs/gig-2" },
      { type: "dispute_update", kind: "booking", path: "/bookings/booking-1" },
    ] as const;
    for (const [index, entry] of entries.entries()) {
      await notify({
        userId: String(user._id),
        type: entry.type,
        title: `Client update ${index + 1}`,
        body: "There's an update about your booking.",
        link: entry.path,
        dedupeKey: `client-type:${entry.type}`,
      });
    }

    const notifications = await listNotifications(actor);
    const actualByPath = new Map(notifications.map((notification) => [notification.path, notification.kind]));
    for (const entry of entries) expect(actualByPath.get(entry.path)).toBe(entry.kind);
    expect(await EmailDeliveryModel.countDocuments({})).toBe(0);
  });

  it.each([
    [89, true, 90],
    [90, false, 90],
    [91, false, 91],
  ])("enforces the daily email cap when the current count is %i", async (count, expected, finalCount) => {
    const day = "2026-04-15";
    await EmailLogModel.create({ day, count });

    expect(await reserveDailyEmailSlot(day)).toBe(expected);
    expect((await EmailLogModel.findOne({ day }).lean().exec())?.count).toBe(finalCount);
  });

  it("allows disabling event reminders without disabling transactional email", async () => {
    const user = await seedUser({ clerkUserId: "notification-preferences" });
    const actor: AuthenticatedUser = {
      id: String(user._id),
      clerkUserId: user.clerkUserId,
      roles: ["client"],
      activeRole: "client",
      status: "active",
      isAdmin: false,
    };
    const sent: string[] = [];
    setNotificationEmailSenderForTests(async (message) => { sent.push(message.subject); });

    await updateNotificationPrefs(actor, { eventReminderEmail: false });
    await notify({
      userId: String(user._id),
      type: "event_reminder",
      title: "Upcoming event",
      body: "Your booking is in two days.",
    });
    await notify({
      userId: String(user._id),
      type: "booking_confirmed",
      title: "Booking confirmed",
      body: "Your booking is confirmed.",
    });
    await processPendingNotificationEmails();

    expect(sent).toEqual(["Booking confirmed"]);
    expect(await NotificationModel.countDocuments({ userId: user._id })).toBe(2);
    expect(await EmailDeliveryModel.countDocuments({ status: "skipped" })).toBe(1);
    expect(await EmailDeliveryModel.countDocuments({ status: "sent" })).toBe(1);
  });

  it("creates one in-app gig-match digest per artist and IST day", async () => {
    const now = new Date("2026-04-15T12:00:00.000Z");
    const [artist, client] = await Promise.all([
      seedUser({ clerkUserId: "notification-digest-artist", roles: ["artist"] }),
      seedUser({ clerkUserId: "notification-digest-client", roles: ["client"] }),
    ]);
    await ArtistProfileModel.create({
      userId: artist._id,
      slug: "digest-artist",
      displayName: "Digest Artist",
      primaryCategory: "music-and-bands",
      city: "Mumbai",
      status: "published",
    });
    await GigModel.create({
      clientId: client._id,
      title: "Wedding music set",
      category: "music-and-bands",
      description: "A live performance at a wedding.",
      city: "Mumbai",
      venueType: "indoor",
      eventDate: "2026-04-25",
      startTime: "18:00",
      durationHours: 2,
      budgetMinPaise: 500_000,
      budgetMaxPaise: 1_000_000,
      status: "open",
      expiresAt: new Date("2026-04-20T12:00:00.000Z"),
      createdAt: new Date(now.valueOf() - 60 * 60 * 1_000),
    });

    expect(await queueDailyGigMatchDigests(now)).toBe(1);
    expect(await queueDailyGigMatchDigests(now)).toBe(0);
    expect(await NotificationModel.find({ userId: artist._id, type: "gig_matches_digest" }).lean().exec()).toHaveLength(1);
    expect(await EmailDeliveryModel.countDocuments()).toBe(0);
  });

  it("queues one 48-hour event reminder per active booking participant", async () => {
    const now = new Date("2026-04-15T12:00:00.000Z");
    const [artist, client] = await Promise.all([
      seedUser({ clerkUserId: "notification-event-artist", roles: ["artist"] }),
      seedUser({ clerkUserId: "notification-event-client", roles: ["client"] }),
    ]);
    await BookingModel.create({
      artistId: artist._id,
      clientId: client._id,
      status: "confirmed",
      eventDate: "2026-04-17",
      eventTime: "17:30",
      eventStartsAt: new Date("2026-04-17T12:00:00.000Z"),
      city: "Mumbai",
      agreedPaise: 100_000,
      feeSnapshot: {
        clientFeePaise: 0,
        clientTotalPaise: 100_000,
        artistCommissionPaise: 0,
        artistPayoutPaise: 100_000,
        cultgigRevenuePaise: 0,
      },
    });

    expect(await queueDueEventReminders(now)).toBe(2);
    expect(await queueDueEventReminders(now)).toBe(0);
    expect(await NotificationModel.countDocuments({ type: "event_reminder" })).toBe(2);
    expect(await EmailDeliveryModel.countDocuments({ status: "pending" })).toBe(2);
  });

  it("escapes dynamic email content and only links to internal destinations", () => {
    const rendered = renderNotificationEmail({
      title: "<img src=x onerror=alert(1)>",
      body: "Use & keep this 'safe'.",
      link: "https://evil.example/steal",
      appUrl: "https://cultgig.example",
      grievanceEmail: "support@example.test",
    });

    expect(rendered.html).toContain("&lt;img");
    expect(rendered.html).not.toContain("<img");
    expect(rendered.html).toContain("https://cultgig.example/notifications");
    expect(rendered.html).not.toContain("evil.example");
    expect(rendered.text).toContain("support@example.test");
  });

  it("retries email once and never fails notification creation", async () => {
    const user = await seedUser({ clerkUserId: "notification-email-failure" });
    let attempts = 0;
    setNotificationEmailSenderForTests(async () => {
      attempts += 1;
      throw new Error("provider unavailable");
    });

    await expect(notify({
      userId: String(user._id),
      type: "payout_paid",
      title: "Payout sent",
      body: "Your payout was sent.",
    })).resolves.toMatchObject({ created: true });
    await processPendingNotificationEmails();

    expect(attempts).toBe(2);
    expect(await NotificationModel.countDocuments({ userId: user._id })).toBe(1);
    expect(await EmailDeliveryModel.findOne().lean().exec()).toMatchObject({ status: "failed", attempts: 2 });
  });
});

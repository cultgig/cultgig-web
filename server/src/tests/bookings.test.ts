import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { indexModels } from "../models";
import {
  BlockedDateModel,
  BookingModel,
  MessageModel,
  NotificationModel,
  PayoutModel,
  ReportModel,
} from "../models/Marketplace";
import { UserModel } from "../models/User";
import { confirmCompletion, markEventCompleted, markEventStarted, reportProblem, transitionBooking } from "../modules/bookings/actions";
import { getBooking, listMyBookings } from "../modules/bookings/queries";
import { autoCompleteBookings, releaseDuePayouts } from "../modules/bookings/system";
import { PAYOUT_HOLD_HOURS } from "../../../src/domain/timers";
import { setNotificationEmailAutoDispatchForTests } from "../modules/notifications";
import { asActor, HOUR, seedBooking, seedConversation, seedPair } from "./bookingFixtures";
import { clearCollections, createFakeAuthSession, seedUser } from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });
let replicaSet: MongoMemoryReplSet;

const rpc = (headers: Record<string, string>, action: string, input: unknown) =>
  request(app).post("/api/rpc").set(headers).send({ action, input });

/** 18:00 IST on 15 January 2030. */
const START = new Date("2030-01-15T12:30:00.000Z");
const before = (hours: number) => new Date(START.valueOf() - hours * HOUR);
const after = (hours: number) => new Date(START.valueOf() + hours * HOUR);

describe("booking actions", () => {
  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-booking-tests" });
    await Promise.all(indexModels.map((model) => model.init()));
    setNotificationEmailAutoDispatchForTests(true);
  }, 120_000);
  beforeEach(clearCollections);
  afterAll(async () => {
    setNotificationEmailAutoDispatchForTests(false);
    await mongoose.disconnect();
    await replicaSet.stop();
  });

  describe("getBooking", () => {
    it.each([
      ["awaiting_payment", true, false],
      ["cancelled", true, false],
      ["confirmed", false, false],
      ["confirmed", true, true],
      ["in_progress", true, true],
      ["completed", true, true],
    ] as const)("%s with contactsUnlocked=%s reveals contacts: %s", async (status, unlocked, revealed) => {
      const pair = await seedPair();
      const booking = await seedBooking(pair, status, START);
      await seedConversation(pair, booking._id, unlocked);

      const response = await rpc(fakeAuth.authenticate(pair.artist.clerkUserId), "getBooking", { id: String(booking._id) });

      expect(response.status, JSON.stringify(response.body)).toBe(200);
      expect(response.body.data.contact).toEqual(revealed ? { email: pair.client.email, phone: null } : null);
      expect(JSON.stringify(response.body.data).includes(pair.client.email)).toBe(revealed);
    });

    it("includes the phone number only when the other person added one", async () => {
      const pair = await seedPair();
      await UserModel.updateOne({ _id: pair.client._id }, { contactPhone: "+91 98200 12345" });
      const booking = await seedBooking(pair, "confirmed", START);
      await seedConversation(pair, booking._id, true);

      const forArtist = await getBooking(asActor(pair.artist, "artist"), String(booking._id), before(48));
      const forClient = await getBooking(asActor(pair.client, "client"), String(booking._id), before(48));

      expect(forArtist.contact).toEqual({ email: pair.client.email, phone: "+91 98200 12345" });
      expect(forClient.contact).toEqual({ email: pair.artist.email, phone: null });
    });

    it("shows each side its own money and refuses everyone else, admins included", async () => {
      const pair = await seedPair();
      const booking = await seedBooking(pair, "confirmed", START);
      const forArtist = await getBooking(asActor(pair.artist, "artist"), String(booking._id));
      const forClient = await getBooking(asActor(pair.client, "client"), String(booking._id));
      expect(forArtist.money).toEqual({ agreedPaise: 200_000, feePaise: 20_000, netPaise: 180_000 });
      expect(forClient.money).toEqual({ agreedPaise: 200_000, feePaise: 10_000, netPaise: 210_000 });

      const stranger = await seedUser({ clerkUserId: "booking-stranger", roles: ["client"] });
      const response = await rpc(fakeAuth.authenticate(stranger.clerkUserId), "getBooking", { id: String(booking._id) });
      expect(response.body.error.code).toBe("forbidden");
      await expect(getBooking({ ...asActor(stranger, "client"), isAdmin: true }, String(booking._id)))
        .rejects.toMatchObject({ code: "forbidden" });
    });
  });

  describe("event day", () => {
    it("lets only the artist start the event, and only on the event date in India", async () => {
      const pair = await seedPair();
      const booking = await seedBooking(pair, "confirmed", START);
      const id = String(booking._id);

      await expect(markEventStarted(asActor(pair.client, "client"), id, START)).rejects.toMatchObject({ code: "forbidden" });
      // 23:59 IST on the 14th.
      await expect(markEventStarted(asActor(pair.artist, "artist"), id, new Date("2030-01-14T18:29:00.000Z")))
        .rejects.toMatchObject({ code: "invalid_transition" });
      // 00:01 IST on the 15th is still the 14th in UTC.
      await expect(markEventStarted(asActor(pair.artist, "artist"), id, new Date("2030-01-14T18:31:00.000Z")))
        .resolves.toEqual({ status: "in_progress" });
      await expect(markEventStarted(asActor(pair.artist, "artist"), id, START)).resolves.toEqual({ status: "in_progress" });

      const saved = await BookingModel.findById(id).lean().exec();
      expect(saved?.statusHistory.map((entry: { status: string }) => entry.status)).toEqual(["in_progress"]);
      expect(await NotificationModel.countDocuments({ userId: pair.client._id })).toBe(1);
    });

    it("completes only after the start, moving to completion_pending and asking the client", async () => {
      const pair = await seedPair();
      const booking = await seedBooking(pair, "confirmed", START);
      const id = String(booking._id);

      await expect(markEventCompleted(asActor(pair.artist, "artist"), id, before(1))).rejects.toMatchObject({ code: "invalid_transition" });
      await expect(markEventCompleted(asActor(pair.client, "client"), id, after(3))).rejects.toMatchObject({ code: "forbidden" });
      await expect(markEventCompleted(asActor(pair.artist, "artist"), id, after(3))).resolves.toEqual({ status: "completion_pending" });

      const saved = await BookingModel.findById(id).lean().exec();
      expect(saved?.completionDueAt).toEqual(after(3 + 72));
      expect(saved?.statusHistory.map((entry: { status: string }) => entry.status)).toEqual(["in_progress", "completion_pending"]);
      expect(await NotificationModel.countDocuments({ userId: pair.client._id, type: "completion_requested" })).toBe(1);
      const details = await getBooking(asActor(pair.client, "client"), id, after(4));
      expect(details.timeline.map((entry) => entry.status)).toEqual(["in_progress", "completion_pending"]);
      expect(details.actions.confirmCompletion).toBe(true);
    });

    it("can't be bypassed through the general transition action", async () => {
      const pair = await seedPair();
      const booking = await seedBooking(pair, "confirmed", START);
      const id = String(booking._id);
      const artist = asActor(pair.artist, "artist");

      await expect(transitionBooking(artist, id, "in_progress", undefined, before(48))).rejects.toMatchObject({ code: "invalid_transition" });
      await expect(transitionBooking(artist, id, "completion_pending", undefined, before(48))).rejects.toMatchObject({ code: "invalid_transition" });
      await expect(transitionBooking(artist, id, "disputed", "Venue is closed", START)).rejects.toMatchObject({ code: "invalid_transition" });
      expect((await BookingModel.findById(id).lean().exec())?.status).toBe("confirmed");
      expect(await ReportModel.countDocuments()).toBe(0);
    });

    it("lets only the right actor move each state", async () => {
      const pair = await seedPair();
      const artist = asActor(pair.artist, "artist");
      const client = asActor(pair.client, "client");
      const unpaid = await seedBooking(pair, "awaiting_payment", START);
      for (const actor of [artist, client]) {
        await expect(transitionBooking(actor, String(unpaid._id), "confirmed")).rejects.toMatchObject({ code: "forbidden" });
      }

      const working = await seedBooking(pair, "in_progress", START);
      await expect(transitionBooking(client, String(working._id), "completion_pending", undefined, after(1))).rejects.toMatchObject({ code: "forbidden" });
      const delivered = await seedBooking(pair, "completion_pending", START);
      await expect(transitionBooking(artist, String(delivered._id), "completed")).rejects.toMatchObject({ code: "forbidden" });
      await expect(transitionBooking(client, String(delivered._id), "completed", undefined, after(5))).resolves.toEqual({ status: "completed" });

      const saved = await BookingModel.findById(delivered._id).lean().exec();
      expect(saved?.completedAt).toEqual(after(5));
    });

    it("lets only the client confirm completion and starts the 24-hour payout hold", async () => {
      const pair = await seedPair();
      const booking = await seedBooking(pair, "completion_pending", START, {
        paymentStatus: "paid",
        completionDueAt: after(72),
      });
      const id = String(booking._id);
      const stranger = await seedUser({ clerkUserId: "completion-stranger", roles: ["client"] });

      await expect(confirmCompletion(asActor(pair.artist, "artist"), id)).rejects.toMatchObject({ code: "forbidden" });
      expect((await rpc(fakeAuth.authenticate(stranger.clerkUserId), "confirmCompletion", { bookingId: id })).status).toBe(403);
      expect((await rpc(fakeAuth.authenticate(pair.artist.clerkUserId), "confirmCompletion", { bookingId: id })).status).toBe(403);
      expect((await rpc(fakeAuth.authenticate(pair.client.clerkUserId), "confirmCompletion", { bookingId: id })).status).toBe(200);
      const completed = await BookingModel.findById(id).lean().exec();
      expect(completed?.status).toBe("completed");
      expect(completed?.completedAt).toBeInstanceOf(Date);
      expect(await PayoutModel.countDocuments({ bookingId: booking._id })).toBe(0);

      const releaseAfter = new Date(completed!.completedAt!.valueOf() + PAYOUT_HOLD_HOURS * HOUR);
      expect(await releaseDuePayouts(new Date(releaseAfter.valueOf() - 1))).toBe(0);
      expect(await releaseDuePayouts(releaseAfter)).toBe(1);
      expect(await PayoutModel.findOne({ bookingId: booking._id }).lean().exec()).toMatchObject({ status: "releasable" });
    });

    it("auto-completes after the client takes no action for 72 hours", async () => {
      const pair = await seedPair();
      const due = after(72);
      const booking = await seedBooking(pair, "completion_pending", START, { completionDueAt: due });

      expect(await autoCompleteBookings(new Date(due.valueOf() - 1))).toBe(0);
      expect(await autoCompleteBookings(due)).toBe(1);
      expect((await BookingModel.findById(booking._id).lean().exec())?.status).toBe("completed");
      expect(await autoCompleteBookings(after(200))).toBe(0);
    });
  });

  describe("reportProblem", () => {
    it("disputes work under way, tells the other side and stops auto-completion", async () => {
      const pair = await seedPair();
      const booking = await seedBooking(pair, "completion_pending", START, { completionDueAt: after(72) });
      const id = String(booking._id);

      await expect(reportProblem(asActor(pair.client, "client"), id, "The second set never happened.", after(2)))
        .resolves.toEqual({ status: "disputed", disputed: true });
      await expect(reportProblem(asActor(pair.client, "client"), id, "Sending it again.", after(3)))
        .resolves.toEqual({ status: "disputed", disputed: true });

      expect(await ReportModel.countDocuments({ targetId: booking._id, targetType: "booking" })).toBe(1);
      expect(await NotificationModel.countDocuments({ userId: pair.artist._id, type: "dispute_opened" })).toBe(1);
      expect(await autoCompleteBookings(after(200))).toBe(0);
      expect((await BookingModel.findById(id).lean().exec())?.status).toBe("disputed");
    });

    it("records a report for support only when no dispute is possible", async () => {
      const pair = await seedPair();
      const booking = await seedBooking(pair, "confirmed", START);

      await expect(reportProblem(asActor(pair.client, "client"), String(booking._id), "The artist is not replying."))
        .resolves.toEqual({ status: "confirmed", disputed: false });

      expect(await ReportModel.countDocuments()).toBe(1);
      expect(await NotificationModel.countDocuments()).toBe(0);
      expect(await MessageModel.countDocuments()).toBe(0);
      expect((await getBooking(asActor(pair.client, "client"), String(booking._id))).problemReported).toBe(true);
      expect((await getBooking(asActor(pair.artist, "artist"), String(booking._id))).problemReported).toBe(false);
    });

    it("keeps contact details in a reason hidden from the other side before unlock", async () => {
      const pair = await seedPair();
      const booking = await seedBooking(pair, "awaiting_payment", START);
      const eventDate = booking.eventDate;
      await BlockedDateModel.create({ artistId: pair.profile._id, date: eventDate, reason: "hold", bookingId: booking._id });

      await transitionBooking(asActor(pair.client, "client"), String(booking._id), "cancelled", "Call me on 98765 43210 instead");

      const messages = await MessageModel.find().lean().exec();
      expect(JSON.stringify(messages)).not.toContain("98765");
      expect((await BookingModel.findById(booking._id).lean().exec())?.cancelReason).not.toContain("98765");
      expect(await BlockedDateModel.countDocuments({ bookingId: booking._id })).toBe(0);
    });
  });

  describe("listMyBookings", () => {
    it("filters by status, role and month, and pages with a cursor", async () => {
      const pair = await seedPair();
      for (let index = 0; index < 23; index += 1) await seedBooking(pair, "confirmed", after(index * 24));
      await seedBooking(pair, "cancelled", START);
      const artist = asActor(pair.artist, "artist");

      const first = await listMyBookings(artist, { status: "confirmed", role: "artist" });
      const second = await listMyBookings(artist, { status: "confirmed", role: "artist", cursor: first.nextCursor! });
      expect(first.items).toHaveLength(20);
      expect(second.items).toHaveLength(3);
      expect(second.nextCursor).toBeNull();
      const ids = [...first.items, ...second.items].map((item) => item.id);
      expect(new Set(ids).size).toBe(23);
      expect([...first.items, ...second.items].map((item) => item.eventDate)).toEqual(
        [...first.items, ...second.items].map((item) => item.eventDate).sort(),
      );
      expect(first.counts).toEqual({ confirmed: 23, cancelled: 1 });
      expect(first.items[0]).toMatchObject({ viewerRole: "artist", otherPartyName: "Riya Client", amountPaise: 180_000 });

      expect((await listMyBookings(artist, { role: "client" })).items).toEqual([]);
      const clientBookings = await listMyBookings(asActor(pair.client, "client"), { role: "client", status: "confirmed" });
      expect(clientBookings.items).toHaveLength(20);
      expect(clientBookings.nextCursor).toBeTruthy();
      expect(clientBookings.items[0]).toMatchObject({ viewerRole: "client", otherPartyName: "Meera Live", amountPaise: 210_000 });
      // 15 to 31 January fall in the month; the rest are in February.
      expect((await listMyBookings(artist, { month: "2030-01", status: "confirmed" })).items).toHaveLength(17);
    });

    it("never returns another person's bookings and rejects a bad cursor", async () => {
      const pair = await seedPair();
      await seedBooking(pair, "confirmed", START);
      const other = await seedPair();

      const response = await rpc(fakeAuth.authenticate(other.artist.clerkUserId), "listMyBookings", {});
      expect(response.body.data.items).toEqual([]);
      await expect(listMyBookings(asActor(pair.artist, "artist"), { cursor: "nonsense" })).rejects.toMatchObject({ code: "invalid_input" });
    });
  });
});

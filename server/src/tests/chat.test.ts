import mongoose, { Types } from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { CHAT_MASK_STRIKE_LIMIT } from "../../../src/domain/masking";
import { unlockContactsForConfirmedBooking, resetChatSendRateLimitsForTests } from "../modules/chat/actions";
import { indexModels } from "../models";
import {
  BookingModel,
  ChatAbuseQueueModel,
  ConversationModel,
  GigModel,
  MessageModel,
  MessageOriginalModel,
} from "../models/Marketplace";
import { UserModel } from "../models/User";
import { clearCollections, createFakeAuthSession, seedUser } from "./helpers";

const fakeAuth = createFakeAuthSession();
const app = createApp({ authDependencies: fakeAuth.authDependencies });
let replicaSet: MongoMemoryReplSet;
let sequence = 0;

const rpc = (headers: Record<string, string>, action: string, input: unknown) =>
  request(app).post("/api/rpc").set(headers).send({ action, input });

async function setupConversation() {
  const suffix = ++sequence;
  const client = await seedUser({
    clerkUserId: `chat-client-${suffix}`,
    name: "Riya Client",
    roles: ["client"],
  });
  const artist = await seedUser({
    clerkUserId: `chat-artist-${suffix}`,
    name: "Meera Artist",
    roles: ["artist"],
  });
  const refId = new Types.ObjectId();
  const conversation = await ConversationModel.create({
    participants: [client._id, artist._id],
    context: { type: "gig", refId },
  });
  return {
    client,
    artist,
    conversation,
    clientHeaders: fakeAuth.authenticate(client.clerkUserId),
    artistHeaders: fakeAuth.authenticate(artist.clerkUserId),
  };
}

describe("secure chat", () => {
  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-chat-tests" });
    await Promise.all(indexModels.map((model) => model.init()));
  }, 120_000);

  beforeEach(async () => {
    await clearCollections();
    resetChatSendRateLimitsForTests();
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await replicaSet?.stop();
  });

  it("masks persisted text, retains originals privately, and denies nonparticipants", async () => {
    const { clientHeaders, conversation } = await setupConversation();
    const sent = await rpc(clientHeaders, "sendMessage", {
      conversationId: String(conversation._id),
      body: "Call me on 9876543210 about the event.",
      attachmentIds: [],
    });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    const message = await MessageModel.findById(sent.body.data.id).lean();
    expect(message?.body).toBe("••••");
    expect(await MessageOriginalModel.findOne({ messageId: message?._id }).select("+body").lean()).toMatchObject({
      body: "Call me on 9876543210 about the event.",
    });

    const visible = await rpc(clientHeaders, "getMessages", { conversationId: String(conversation._id) });
    expect(JSON.stringify(visible.body)).not.toContain("9876543210");
    expect(visible.body.data.items[0].body).toBe("••••");

    const stranger = await seedUser({
      clerkUserId: `chat-stranger-${++sequence}`,
      roles: ["client"],
    });
    const denied = await rpc(fakeAuth.authenticate(stranger.clerkUserId), "getMessages", {
      conversationId: String(conversation._id),
    });
    expect(denied.status).toBe(404);
    const deniedSend = await rpc(fakeAuth.authenticate(stranger.clerkUserId), "sendMessage", {
      conversationId: String(conversation._id),
      body: "A private message",
      attachmentIds: [],
    });
    expect(deniedSend.status).toBe(404);
    expect(await MessageModel.countDocuments({ conversationId: conversation._id })).toBe(1);
  });

  it("returns only messages after the polling cursor", async () => {
    const { clientHeaders, conversation } = await setupConversation();
    const first = await rpc(clientHeaders, "sendMessage", {
      conversationId: String(conversation._id),
      body: "First message",
      attachmentIds: [],
    });
    const afterFirst = await rpc(clientHeaders, "getMessages", {
      conversationId: String(conversation._id),
    });
    const cursor = afterFirst.body.data.nextCursor;
    expect(cursor).toBe(first.body.data.id);

    const second = await rpc(clientHeaders, "sendMessage", {
      conversationId: String(conversation._id),
      body: "Second message",
      attachmentIds: [],
    });
    const poll = await rpc(clientHeaders, "getMessages", {
      conversationId: String(conversation._id),
      afterCursor: cursor,
    });
    expect(poll.body.data.items.map((item: { id: string }) => item.id)).toEqual([second.body.data.id]);
  });

  it("lists participant-safe conversation context, previews, avatars, and unread counts", async () => {
    const { client, artist, clientHeaders, conversation } = await setupConversation();
    const gig = await GigModel.create({
      clientId: client._id,
      title: "Wedding reception performance",
      status: "draft",
    });
    await UserModel.updateOne({ _id: artist._id }, {
      $set: { avatarUrl: "https://images.example.test/artist.jpg", contactPhone: "+919876543210" },
    });
    await ConversationModel.updateOne({ _id: conversation._id }, {
      $set: {
        "context.type": "gig",
        "context.refId": gig._id,
        lastMessagePreview: "Call me on ••••",
        lastMessageAt: new Date("2026-04-15T12:00:00.000Z"),
        [`unread.${String(client._id)}`]: 2,
      },
    });

    const response = await rpc(clientHeaders, "listConversations", {});
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0]).toMatchObject({
      id: String(conversation._id),
      context: { type: "gig", refId: String(gig._id) },
      subject: "Wedding reception performance",
      lastMessagePreview: "Call me on ••••",
      unreadCount: 2,
      otherParticipant: { name: "Meera Artist", avatarUrl: "https://images.example.test/artist.jpg" },
      contactsUnlocked: false,
    });
    expect(JSON.stringify(response.body)).not.toContain("+919876543210");

    const stranger = await seedUser({ clerkUserId: `chat-list-stranger-${++sequence}`, roles: ["client"] });
    const strangerList = await rpc(fakeAuth.authenticate(stranger.clerkUserId), "listConversations", {});
    expect(strangerList.body.data).toEqual([]);
  });

  it("queues repeated masked attempts and applies a one-hour cooldown", async () => {
    const { clientHeaders, client, conversation } = await setupConversation();
    for (let attempt = 0; attempt <= CHAT_MASK_STRIKE_LIMIT; attempt += 1) {
      const response = await rpc(clientHeaders, "sendMessage", {
        conversationId: String(conversation._id),
        body: "Call 9876543210",
        attachmentIds: [],
      });
      expect(response.status, JSON.stringify(response.body)).toBe(200);
    }

    const blocked = await rpc(clientHeaders, "sendMessage", {
      conversationId: String(conversation._id),
      body: "One more message",
      attachmentIds: [],
    });
    expect(blocked.status).toBe(429);
    expect(await ChatAbuseQueueModel.findOne({ userId: client._id }).lean()).toMatchObject({
      strikeCount: CHAT_MASK_STRIKE_LIMIT + 1,
      status: "open",
    });
  });

  it("unlocks contact sharing only for a confirmed booking", async () => {
    const { client, artist, clientHeaders } = await setupConversation();
    await UserModel.updateOne({ _id: artist._id }, { $set: { contactPhone: "+919876543210" } });
    const booking = await BookingModel.create({
      artistId: artist._id,
      clientId: client._id,
      status: "confirmed",
      eventDate: "2099-01-15",
      eventTime: "19:00",
      eventStartsAt: new Date("2099-01-15T13:30:00.000Z"),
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
    const conversation = await ConversationModel.create({
      participants: [client._id, artist._id],
      context: { type: "booking", refId: booking._id },
    });

    expect(await unlockContactsForConfirmedBooking(String(booking._id))).toBe(true);
    expect(await ConversationModel.findById(conversation._id).lean()).toMatchObject({ contactsUnlocked: true });
    expect(await MessageModel.findOne({ conversationId: conversation._id }).lean()).toMatchObject({
      kind: "system",
      system: true,
    });
    const conversations = await rpc(clientHeaders, "listConversations", {});
    expect(conversations.body.data.find((item: { id: string }) => item.id === String(conversation._id))).toMatchObject({
      contactsUnlocked: true,
      otherContactPhone: "+919876543210",
    });
  });

  it("adds a system message when a participant cancels a booking", async () => {
    const { client, artist, clientHeaders } = await setupConversation();
    const booking = await BookingModel.create({
      artistId: artist._id,
      clientId: client._id,
      status: "confirmed",
      eventDate: "2099-01-15",
      eventTime: "19:00",
      eventStartsAt: new Date("2099-01-15T13:30:00.000Z"),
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
    const conversation = await ConversationModel.create({
      participants: [client._id, artist._id],
      context: { type: "booking", refId: booking._id },
    });

    const cancelled = await rpc(clientHeaders, "transitionBooking", {
      bookingId: String(booking._id),
      to: "cancelled",
      reason: "The event date changed.",
    });
    expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
    expect(await MessageModel.findOne({ conversationId: conversation._id }).lean()).toMatchObject({
      kind: "system",
      system: true,
      body: expect.stringContaining("Booking cancelled by the client"),
    });
    expect(await BookingModel.findById(booking._id).lean()).toMatchObject({
      status: "cancelled",
      cancelledBy: "client",
      cancelReason: "The event date changed.",
    });
  });
});

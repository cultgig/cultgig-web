import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ApplicationModel,
  ArtistProfileModel,
  BookingModel,
  ConversationModel,
  GigModel,
  MessageModel,
  NotificationModel,
  ProposalModel,
  ReviewModel,
} from "../models/Marketplace";
import { buildSnapshot } from "../modules/snapshot";
import { clearCollections, seedUser, startTestDatabase, stopTestDatabase } from "./helpers";

const createdAt = new Date("2026-12-03T08:00:00.000Z");

describe("marketplace snapshot visibility", () => {
  beforeAll(startTestDatabase);
  beforeEach(clearCollections);
  afterAll(stopTestDatabase);

  async function seedMarketplace() {
    await Promise.all([
      seedUser({ clerkUserId: "artist-a", email: "artist-a@example.test", displayName: "Artist A", roles: ["artist"], activeRole: "artist" }),
      seedUser({ clerkUserId: "artist-b", email: "artist-b@example.test", displayName: "Artist B", roles: ["artist"], activeRole: "artist" }),
      seedUser({ clerkUserId: "client-c", email: "client@example.test", displayName: "Client C", roles: ["client"] }),
    ]);

    const [artistA, artistB] = await Promise.all([
      ArtistProfileModel.create({
        ownerUserId: "artist-a",
        slug: "artist-a",
        status: "published",
        published: true,
        displayName: "Artist A",
        email: "artist-a@example.test",
        phone: "+91-1111111111",
        createdAt,
      }),
      ArtistProfileModel.create({
        ownerUserId: "artist-b",
        slug: "artist-b",
        status: "published",
        published: true,
        displayName: "Artist B",
        email: "artist-b@example.test",
        phone: "+91-2222222222",
        createdAt,
      }),
    ]);
    const profileAId = String(artistA._id);
    const profileBId = String(artistB._id);
    await GigModel.create({
      clientId: "client-c",
      title: "Public gig",
      status: "open",
      reviewStatus: "approved",
      createdAt,
    });
    const privateGig = await GigModel.create({
      clientId: "client-c",
      title: "Private gig",
      status: "draft",
      reviewStatus: "pending",
      createdAt,
    });
    const privateGigId = String(privateGig._id);

    await Promise.all([
      ApplicationModel.create({
        gigId: privateGigId,
        artistProfileId: profileBId,
        artistUserId: "artist-b",
        message: "Private application from B",
        createdAt,
      }),
      ApplicationModel.create({
        gigId: privateGigId,
        artistProfileId: profileAId,
        artistUserId: "artist-a",
        message: "Application from A",
        createdAt,
      }),
      ConversationModel.create({
        clientUserId: "client-c",
        artistUserId: "artist-b",
        artistProfileId: profileBId,
        createdAt,
      }),
      ConversationModel.create({
        clientUserId: "client-c",
        artistUserId: "artist-a",
        artistProfileId: profileAId,
        createdAt,
      }),
      BookingModel.create({
        clientUserId: "client-c",
        artistUserId: "artist-b",
        artistProfileId: profileBId,
        eventDate: "2027-01-01",
        status: "confirmed",
        createdAt,
      }),
      BookingModel.create({
        clientUserId: "client-c",
        artistUserId: "artist-a",
        artistProfileId: profileAId,
        eventDate: "2027-01-02",
        status: "confirmed",
        createdAt,
      }),
      NotificationModel.create({ userId: "artist-a", kind: "system", title: "For A", createdAt }),
      NotificationModel.create({ userId: "artist-b", kind: "system", title: "For B", createdAt }),
      ReviewModel.create({
        reviewerUserId: "client-c",
        artistProfileId: profileAId,
        bookingId: "booking-public",
        status: "published",
        text: "Public review",
        createdAt,
      }),
    ]);
    const conversations = await ConversationModel.find().lean().exec();
    const conversationA = conversations.find((row) => row.artistUserId === "artist-a");
    const conversationB = conversations.find((row) => row.artistUserId === "artist-b");
    if (!conversationA || !conversationB) throw new Error("Test conversation seed failed.");

    await Promise.all([
      MessageModel.create({
        conversationId: String(conversationB._id),
        senderUserId: "artist-b",
        body: "Private conversation message",
        createdAt,
      }),
      ProposalModel.create({
        conversationId: String(conversationB._id),
        version: 1,
        proposedByUserId: "artist-b",
        createdAt,
      }),
      MessageModel.create({
        conversationId: String(conversationA._id),
        senderUserId: "artist-a",
        body: "Artist A message",
        createdAt,
      }),
    ]);
  }

  it("limits private records and contact details to the signed-in artist", async () => {
    await seedMarketplace();

    const snapshot = await buildSnapshot("artist-a");

    expect(snapshot.viewer?.id).toBe("artist-a");
    expect(snapshot.artists.map((artist) => artist.displayName)).toContain("Artist B");
    expect(snapshot.gigs.map((gig) => gig.title)).toEqual(["Public gig"]);
    expect(snapshot.applications.map((application) => application.message)).toEqual(["Application from A"]);
    expect(snapshot.conversations).toHaveLength(1);
    expect(snapshot.conversations[0]?.artistUserId).toBe("artist-a");
    expect(snapshot.conversations[0]?.messages.map((message) => message.body)).toEqual(["Artist A message"]);
    expect(snapshot.bookings.map((booking) => booking.artistUserId)).toEqual(["artist-a"]);
    expect(snapshot.notifications.map((notification) => notification.title)).toEqual(["For A"]);

    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain("artist-b@example.test");
    expect(serialized).not.toContain("+91-2222222222");
    expect(serialized).not.toContain("Private conversation message");
    expect(serialized).not.toContain("Private application from B");
    expect(serialized).not.toContain("For B");
  });

  it("returns public marketplace data only to signed-out visitors", async () => {
    await seedMarketplace();

    const snapshot = await buildSnapshot(null);

    expect(snapshot.viewer).toBeNull();
    expect(snapshot.artists.map((artist) => artist.displayName)).toEqual(expect.arrayContaining(["Artist A", "Artist B"]));
    expect(snapshot.gigs.map((gig) => gig.title)).toEqual(["Public gig"]);
    expect(snapshot.applications).toEqual([]);
    expect(snapshot.conversations).toEqual([]);
    expect(snapshot.bookings).toEqual([]);
    expect(snapshot.notifications).toEqual([]);

    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain("artist-a@example.test");
    expect(serialized).not.toContain("artist-b@example.test");
    expect(serialized).not.toContain("+91-1111111111");
    expect(serialized).not.toContain("+91-2222222222");
  });
});

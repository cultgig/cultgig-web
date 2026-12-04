import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Types } from "mongoose";
import {
  ApplicationModel,
  ArtistProfileModel,
  BookingModel,
  ConversationModel,
  GigModel,
  MessageModel,
  NotificationModel,
  PortfolioItemModel,
  ReviewModel,
} from "../models/Marketplace";
import { buildSnapshot, getSnapshot } from "../modules/snapshot";
import { clearCollections, seedUser, startTestDatabase, stopTestDatabase } from "./helpers";

const createdAt = new Date("2026-12-03T08:00:00.000Z");
const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1_000);
const category = "music-and-bands";

describe("marketplace snapshot visibility", () => {
  beforeAll(startTestDatabase);
  beforeEach(clearCollections);
  afterAll(stopTestDatabase);

  async function seedMarketplace() {
    const [artistAUser, artistBUser, clientUser] = await Promise.all([
      seedUser({ clerkUserId: "artist-a", email: "artist-a@example.test", name: "Artist A", roles: ["artist"] }),
      seedUser({ clerkUserId: "artist-b", email: "artist-b@example.test", name: "Artist B", roles: ["artist"] }),
      seedUser({ clerkUserId: "client-c", email: "client@example.test", name: "Client C", roles: ["client"] }),
    ]);

    const [artistA, artistB] = await Promise.all([
      ArtistProfileModel.create({
        userId: artistAUser._id,
        slug: "artist-a",
        status: "published",
        displayName: "Artist A",
        primaryCategory: category,
        city: "Mumbai",
        publishedAt: createdAt,
      }),
      ArtistProfileModel.create({
        userId: artistBUser._id,
        slug: "artist-b",
        status: "published",
        displayName: "Artist B",
        primaryCategory: category,
        city: "Delhi",
        publishedAt: createdAt,
      }),
    ]);
    const publicGig = await GigModel.create({
      clientId: clientUser._id,
      title: "Public gig",
      category,
      description: "A public event",
      city: "Mumbai",
      venueType: "indoor",
      eventDate: "2027-01-01",
      startTime: "09:00",
      durationHours: 2,
      budgetMinPaise: 10_000,
      budgetMaxPaise: 20_000,
      status: "open",
      expiresAt,
    });
    const privateGig = await GigModel.create({
      clientId: clientUser._id,
      title: "Private gig",
      category,
      description: "A draft event",
      city: "Mumbai",
      venueType: "indoor",
      eventDate: "2027-01-02",
      startTime: "10:00",
      durationHours: 2,
      budgetMinPaise: 10_000,
      budgetMaxPaise: 20_000,
      status: "draft",
      expiresAt,
    });
    const profileAId = artistA._id;
    const profileBId = artistB._id;
    await PortfolioItemModel.create({
      artistId: profileAId,
      kind: "video",
      publicId: "cultgig/test/artist-a/video",
      url: "https://res.cloudinary.com/test/video/upload/cultgig/test/artist-a/video.mp4",
      posterUrl: "https://res.cloudinary.com/test/video/upload/so_0,f_jpg,w_640/cultgig/test/artist-a/video.jpg",
      durationSec: 20,
      bytes: 1_000_000,
      title: "Recent performance",
      status: "active",
    });
    await Promise.all([
      ApplicationModel.create({
        gigId: privateGig._id,
        artistId: profileBId,
        coverNote: "Private application from B",
        quotePaise: 20_000,
      }),
      ApplicationModel.create({
        gigId: privateGig._id,
        artistId: profileAId,
        coverNote: "Application from A",
        quotePaise: 20_000,
      }),
      ConversationModel.create({
        participants: [clientUser._id, artistBUser._id],
        context: { type: "gig", refId: publicGig._id },
      }),
      ConversationModel.create({
        participants: [clientUser._id, artistAUser._id],
        context: { type: "gig", refId: publicGig._id },
      }),
      BookingModel.create({
        clientId: clientUser._id,
        artistId: artistBUser._id,
        eventDate: "2027-01-01",
        eventTime: "14:30",
        eventStartsAt: new Date("2027-01-01T09:00:00.000Z"),
        city: "Mumbai",
        agreedPaise: 20_000,
        feeSnapshot: {
          clientFeePaise: 4_900,
          clientTotalPaise: 24_900,
          artistCommissionPaise: 2_000,
          artistPayoutPaise: 18_000,
          cultgigRevenuePaise: 6_900,
        },
        status: "confirmed",
      }),
      BookingModel.create({
        clientId: clientUser._id,
        artistId: artistAUser._id,
        eventDate: "2027-01-02",
        eventTime: "14:30",
        eventStartsAt: new Date("2027-01-02T09:00:00.000Z"),
        city: "Mumbai",
        agreedPaise: 20_000,
        feeSnapshot: {
          clientFeePaise: 4_900,
          clientTotalPaise: 24_900,
          artistCommissionPaise: 2_000,
          artistPayoutPaise: 18_000,
          cultgigRevenuePaise: 6_900,
        },
        status: "confirmed",
      }),
      NotificationModel.create({ userId: artistAUser._id, type: "system", title: "For A", body: "A notification" }),
      NotificationModel.create({ userId: artistBUser._id, type: "system", title: "For B", body: "Private notification" }),
      ReviewModel.create({
        clientId: clientUser._id,
        artistId: artistAUser._id,
        bookingId: new Types.ObjectId(),
        rating: 5,
        status: "visible",
        text: "Public review",
      }),
    ]);
    const conversations = await ConversationModel.find().lean().exec();
    const conversationA = conversations.find((row) => row.participants.some((id: Types.ObjectId) => id.toString() === artistAUser._id.toString()));
    const conversationB = conversations.find((row) => row.participants.some((id: Types.ObjectId) => id.toString() === artistBUser._id.toString()));
    if (!conversationA || !conversationB) throw new Error("Test conversation seed failed.");

    await Promise.all([
      MessageModel.create({
        conversationId: conversationB._id,
        senderId: artistBUser._id,
        body: "Private conversation message",
      }),
      MessageModel.create({
        conversationId: conversationA._id,
        senderId: artistAUser._id,
        body: "Artist A message",
      }),
    ]);
    return { artistA, artistAUser, artistBUser, clientUser };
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
    expect(snapshot.unreadNotificationCount).toBe(1);
    expect(snapshot.notificationPrefs).toEqual({ eventReminderEmail: true });
    expect(snapshot.artists.find((artist) => artist.displayName === "Artist A")?.portfolio[0]).toMatchObject({
      publicId: "cultgig/test/artist-a/video",
      posterUrl: "https://res.cloudinary.com/test/video/upload/so_0,f_jpg,w_640/cultgig/test/artist-a/video.jpg",
      durationSec: 20,
      bytes: 1_000_000,
    });

    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain("artist-b@example.test");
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
    expect(snapshot.unreadNotificationCount).toBe(0);
    expect(snapshot.artists.find((artist) => artist.displayName === "Artist A")?.portfolio[0]).toMatchObject({
      posterUrl: "https://res.cloudinary.com/test/video/upload/so_0,f_jpg,w_640/cultgig/test/artist-a/video.jpg",
      durationSec: 20,
    });
    expect(snapshot.artists.find((artist) => artist.displayName === "Artist A")?.portfolio[0]).not.toHaveProperty("publicId");
    expect(snapshot.artists.find((artist) => artist.displayName === "Artist A")?.portfolio[0]).not.toHaveProperty("bytes");

    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain("artist-a@example.test");
    expect(serialized).not.toContain("artist-b@example.test");
  });

  it("bounds snapshot pages, scopes them by role, and supports sinceVersion", async () => {
    const client = await seedUser({
      clerkUserId: "snapshot-client",
      email: "snapshot-client@example.test",
      roles: ["client"],
    });
    await GigModel.create(Array.from({ length: 55 }, (_, index) => ({
      clientId: client._id,
      title: `Client gig ${index}`,
      category,
      description: "A public event",
      city: "Mumbai",
      venueType: "indoor",
      eventDate: "2027-01-01",
      startTime: "09:00",
      durationHours: 2,
      budgetMinPaise: 10_000,
      budgetMaxPaise: 20_000,
      status: "open",
      expiresAt,
    })));

    const firstPage = await getSnapshot("snapshot-client", { role: "client" });
    expect(firstPage).toMatchObject({ myArtistProfile: null });
    expect((firstPage.gigs as unknown[]).length).toBe(50);

    const nextCursor = (firstPage.nextCursor as {
      gigs: { createdAt: string; id: string } | null;
    }).gigs;
    expect(nextCursor).not.toBeNull();
    const secondPage = await getSnapshot("snapshot-client", {
      role: "client",
      cursor: { gigs: nextCursor ?? undefined },
    });
    expect((secondPage.gigs as unknown[]).length).toBe(5);

    const unchanged = await getSnapshot("snapshot-client", {
      role: "client",
      sinceVersion: String(firstPage.snapshotVersion),
    });
    expect(unchanged).toEqual({
      unchanged: true,
      snapshotVersion: firstPage.snapshotVersion,
    });
  });
});

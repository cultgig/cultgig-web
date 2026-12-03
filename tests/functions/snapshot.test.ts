import { describe, expect, it } from "vitest";
import { createRouterDependencies, routeRequest } from "../../functions/cultgig-api/src/router";
import { FakeDb } from "./fakeDb";

const timestamp = "2026-12-03T08:00:00.000Z";

function seedUser(db: FakeDb, userId: string, role: "artist" | "client") {
  db.seed("users", userId, {
    email: `${userId}@example.test`,
    displayName: userId,
    phone: `+91-${userId}`,
    city: "Mumbai",
    avatarUrl: "",
    roles: [role],
    activeRole: role,
    onboardingArtist: "complete",
    onboardingClient: "not_started",
    status: "active",
    emailVerified: true,
    createdAt: timestamp,
  });
  db.seedAuthUser(userId, {
    email: `${userId}@example.test`,
    name: userId,
    phone: `+91-${userId}`,
    emailVerification: true,
    createdAt: timestamp,
  });
}

function seedArtist(db: FakeDb, id: string, ownerUserId: string) {
  db.seed("artistProfiles", id, {
    ownerUserId,
    slug: id,
    status: "published",
    published: true,
    displayName: id,
    primaryCategory: "music-and-bands",
    secondaryCategories: [],
    city: "Mumbai",
    travelCities: [],
    travelRadiusKm: 0,
    workingMode: "on_site",
    artistFormat: "solo",
    pricingMode: "quote_required",
    startingPriceInr: null,
    priceMaxInr: null,
    experienceYears: 1,
    languages: ["English"],
    bio: "A public profile bio.",
    equipmentNotes: "",
    avatarUrl: "",
    avatarAlt: "",
    coverUrl: "",
    coverAlt: "",
    createdAt: timestamp,
    updatedAt: timestamp,
    email: `${ownerUserId}@private.example`,
    phone: "+91-0000000000",
  });
  db.seed("servicePackages", `${id}-package`, {
    artistProfileId: id,
    title: "Main set",
    description: "A package",
    category: "music-and-bands",
    format: "on_site",
    pricingMode: "quote_required",
    duration: "60 minutes",
    inclusions: [],
    exclusions: [],
    priceInr: null,
    sortOrder: 0,
  });
  db.seed("portfolioItems", `${id}-portfolio`, {
    artistProfileId: id,
    type: "image",
    title: "Performance",
    caption: "",
    mediaUrl: `https://media.example/${id}.jpg`,
    featured: true,
    ownershipConfirmed: true,
    sortOrder: 0,
    email: `${ownerUserId}@private.example`,
    phone: "+91-0000000000",
  });
  db.seed("availabilityBlocks", `${id}-date`, {
    artistProfileId: id,
    date: "2027-01-03",
  });
}

function seedMarketplace(db: FakeDb) {
  seedUser(db, "artist-a", "artist");
  seedUser(db, "artist-b", "artist");
  seedUser(db, "client-c", "client");
  seedArtist(db, "profile-a", "artist-a");
  seedArtist(db, "profile-b", "artist-b");
  db.seed("userSettings", "artist-b-settings", {
    userId: "artist-b",
    profileVisibility: "public",
    showCityOnProfile: true,
  });

  db.seed("gigs", "public-gig", {
    clientId: "client-c",
    clientDisplayName: "Client C",
    clientType: "individual",
    title: "Public gig",
    category: "music-and-bands",
    status: "open",
    reviewStatus: "approved",
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  db.seed("gigs", "private-gig", {
    clientId: "client-c",
    clientDisplayName: "Client C",
    title: "Private gig",
    status: "draft",
    reviewStatus: "pending",
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  db.seed("applications", "application-b", {
    gigId: "private-gig",
    artistProfileId: "profile-b",
    artistUserId: "artist-b",
    message: "Private application from B",
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  db.seed("applications", "application-a", {
    gigId: "private-gig",
    artistProfileId: "profile-a",
    artistUserId: "artist-a",
    message: "Application from A",
    createdAt: timestamp,
    updatedAt: timestamp,
  });

  db.seed("conversations", "conversation-b-c", {
    clientUserId: "client-c",
    clientName: "Client C",
    artistUserId: "artist-b",
    artistProfileId: "profile-b",
    artistName: "Artist B",
    artistSlug: "artist-b",
    category: "music-and-bands",
    city: "Mumbai",
    lastReadAt: "{}",
    createdAt: timestamp,
    updatedAt: timestamp,
    email: "private@example.test",
    phone: "+91-1111111111",
  });
  db.seed("conversations", "conversation-a-c", {
    clientUserId: "client-c",
    clientName: "Client C",
    artistUserId: "artist-a",
    artistProfileId: "profile-a",
    artistName: "Artist A",
    artistSlug: "artist-a",
    category: "music-and-bands",
    city: "Mumbai",
    lastReadAt: "{}",
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  db.seed("messages", "message-b-c", {
    conversationId: "conversation-b-c",
    senderUserId: "artist-b",
    senderRole: "artist",
    senderName: "Artist B",
    body: "Private conversation message",
    createdAt: timestamp,
  });
  for (let index = 0; index < 205; index += 1) {
    db.seed("messages", `message-a-${index}`, {
      conversationId: "conversation-a-c",
      senderUserId: "artist-a",
      senderRole: "artist",
      senderName: "Artist A",
      body: `Message ${index}`,
      createdAt: new Date(Date.parse(timestamp) + index * 1_000).toISOString(),
    });
  }
  db.seed("proposals", "proposal-a-v1", {
    conversationId: "conversation-a-c",
    version: 1,
    proposedByUserId: "artist-a",
    proposedByRole: "artist",
    proposedByName: "Artist A",
    amountPaise: 100_000,
    currency: "INR",
    status: "pending",
    createdAt: timestamp,
  });
  db.seed("proposals", "proposal-a-v2", {
    conversationId: "conversation-a-c",
    version: 2,
    proposedByUserId: "artist-a",
    proposedByRole: "artist",
    proposedByName: "Artist A",
    amountPaise: 120_000,
    currency: "INR",
    status: "pending",
    createdAt: timestamp,
  });
  db.seed("bookings", "booking-b-c", {
    clientUserId: "client-c",
    artistUserId: "artist-b",
    artistProfileId: "profile-b",
    eventDate: "2027-01-01",
    status: "confirmed",
    paymentStatus: "paid",
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  db.seed("bookings", "booking-a", {
    clientUserId: "client-c",
    artistUserId: "artist-a",
    artistProfileId: "profile-a",
    eventDate: "2027-01-02",
    status: "confirmed",
    paymentStatus: "paid",
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  db.seed("notifications", "notification-a", {
    userId: "artist-a",
    kind: "system",
    title: "For A",
    detail: "",
    path: "/",
    read: false,
    createdAt: timestamp,
  });
  db.seed("notifications", "notification-b", {
    userId: "artist-b",
    kind: "system",
    title: "For B",
    detail: "",
    path: "/",
    read: false,
    createdAt: timestamp,
  });
  db.seed("reviews", "published-review", {
    reviewerUserId: "client-c",
    reviewerName: "Client C",
    artistProfileId: "profile-a",
    bookingId: "booking-a",
    ratingOverall: 5,
    status: "published",
    text: "Public review",
    createdAt: timestamp,
  });
  db.seed("reviews", "private-review", {
    reviewerUserId: "artist-a",
    reviewerName: "Artist A",
    artistProfileId: "profile-b",
    bookingId: "booking-b-c",
    ratingOverall: 4,
    status: "reported",
    text: "Private review",
    createdAt: timestamp,
  });
  db.seed("supportTickets", "ticket-a", {
    userId: "artist-a",
    issueType: "account_help",
    name: "Artist A",
    email: "artist-a@example.test",
    message: "My ticket",
    status: "submitted",
    createdAt: timestamp,
  });
  db.seed("supportTickets", "ticket-b", {
    userId: "artist-b",
    issueType: "account_help",
    name: "Artist B",
    email: "artist-b@example.test",
    message: "Another ticket",
    status: "submitted",
    createdAt: timestamp,
  });
  db.seed("savedArtists", "saved-a", { userId: "artist-a", artistProfileId: "profile-b" });
}

async function snapshot(db: FakeDb, userId: string | null) {
  const dependencies = createRouterDependencies(db);
  const result = await routeRequest({ action: "snapshot", payload: {} }, userId, dependencies);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.message);
  return result.data as Awaited<ReturnType<typeof import("../../functions/cultgig-api/src/snapshot").createSnapshot>>;
}

describe("snapshot action visibility", () => {
  it("limits private records to the signed-in artist while including public marketplace data", async () => {
    const db = new FakeDb();
    seedMarketplace(db);

    const data = await snapshot(db, "artist-a");

    expect(data.viewer).toMatchObject({ id: "artist-a", emailVerified: true });
    expect(data.artists.map((artist) => artist.id)).toEqual(["profile-a", "profile-b"]);
    expect(data.myArtistProfile).toMatchObject({
      id: "profile-a",
      packages: [{ title: "Main set" }],
      portfolio: [{ title: "Performance" }],
      unavailableDates: ["2027-01-03"],
    });
    expect(data.gigs.map((gig) => gig.id)).toEqual(["public-gig"]);
    expect(data.applications.map((application) => application.id)).toEqual(["application-a"]);
    expect(data.conversations).toHaveLength(1);
    expect(data.conversations[0]?.id).toBe("conversation-a-c");
    expect(data.conversations[0]?.messages).toHaveLength(200);
    expect(data.conversations[0]?.messages[0]?.body).toBe("Message 5");
    expect(data.conversations[0]?.messages.at(-1)?.body).toBe("Message 204");
    expect(data.conversations[0]?.proposals.map((proposal) => proposal.version)).toEqual([1, 2]);
    expect(data.bookings.map((booking) => booking.id)).toEqual(["booking-a"]);
    expect(data.notifications.map((notification) => notification.id)).toEqual(["notification-a"]);
    expect(data.reviews.map((review) => review.id)).toEqual(["published-review", "private-review"]);
    expect(data.supportTickets.map((ticket) => ticket.id)).toEqual(["ticket-a"]);
    expect(data.savedArtistIds).toEqual(["profile-b"]);

    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain("artist-b@example.test");
    expect(serialized).not.toContain("+91-artist-b");
    expect(serialized).not.toContain("private@example.test");
    expect(serialized).not.toContain("+91-1111111111");
    expect(serialized).not.toContain("Private conversation message");
    expect(serialized).not.toContain("Private application from B");
    expect(serialized).not.toContain("For B");
  });

  it("returns only public data to a signed-out visitor", async () => {
    const db = new FakeDb();
    seedMarketplace(db);

    const data = await snapshot(db, null);

    expect(data.viewer).toBeNull();
    expect(data.settings).toBeNull();
    expect(data.myArtistProfile).toBeNull();
    expect(data.myClientProfile).toBeNull();
    expect(data.artists.map((artist) => artist.id)).toEqual(["profile-a", "profile-b"]);
    expect(data.gigs.map((gig) => gig.id)).toEqual(["public-gig"]);
    expect(data.applications).toEqual([]);
    expect(data.conversations).toEqual([]);
    expect(data.bookings).toEqual([]);
    expect(data.notifications).toEqual([]);
    expect(data.savedArtistIds).toEqual([]);
    expect(data.reviews.map((review) => review.id)).toEqual(["published-review"]);
    expect(data.supportTickets).toEqual([]);

    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain("artist-a@example.test");
    expect(serialized).not.toContain("artist-b@example.test");
    expect(serialized).not.toContain("+91-artist-a");
    expect(serialized).not.toContain("+91-artist-b");
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ApplicationModel,
  ArtistProfileModel,
  BookingModel,
  GigModel,
  OfferModel,
  WebhookEventModel,
} from "../models/Marketplace";
import { UserModel } from "../models/User";
import { clearCollections, seedUser, startTestDatabase, stopTestDatabase } from "./helpers";

const indexedModels = [
  UserModel,
  ArtistProfileModel,
  ApplicationModel,
  BookingModel,
  OfferModel,
  WebhookEventModel,
];

describe("marketplace model indexes", () => {
  beforeAll(async () => {
    await startTestDatabase();
    await Promise.all(indexedModels.map((model) => model.init()));
  });
  beforeEach(clearCollections);
  afterAll(stopTestDatabase);

  it("enforces unique Clerk user IDs and artist profile ownership", async () => {
    const user = await seedUser();
    await expect(UserModel.create({
      clerkUserId: user.clerkUserId,
      email: "other@example.test",
      name: "Other",
    })).rejects.toMatchObject({ code: 11000 });

    await ArtistProfileModel.create({
      userId: user._id,
      slug: "first-artist",
      displayName: "Artist",
      primaryCategory: "music-and-bands",
      city: "Mumbai",
    });
    await expect(ArtistProfileModel.create({
      userId: user._id,
      slug: "second-artist",
      displayName: "Artist",
      primaryCategory: "music-and-bands",
      city: "Mumbai",
    })).rejects.toMatchObject({ code: 11000 });
  });

  it("allows only one pending offer per booking", async () => {
    const [artist, client] = await Promise.all([
      seedUser({ clerkUserId: "artist", roles: ["artist"] }),
      seedUser({ clerkUserId: "client", roles: ["client"] }),
    ]);
    const booking = await BookingModel.create({
      artistId: artist._id,
      clientId: client._id,
      eventDate: "2027-01-01",
      eventTime: "14:30",
      eventStartsAt: new Date("2027-01-01T09:00:00.000Z"),
      city: "Mumbai",
      agreedPaise: 10_000,
      feeSnapshot: {
        clientFeePaise: 4_900,
        clientTotalPaise: 14_900,
        artistCommissionPaise: 1_000,
        artistPayoutPaise: 9_000,
        cultgigRevenuePaise: 5_900,
      },
      status: "negotiating",
    });
    expect(booking.eventDate).toBe("2027-01-01");
    expect(booking.eventStartsAt.toISOString()).toBe("2027-01-01T09:00:00.000Z");
    const offer = {
      bookingId: booking._id,
      version: 1,
      fromRole: "artist" as const,
      amountPaise: 10_000,
      expiresAt: new Date(Date.now() + 60_000),
      status: "pending" as const,
    };
    await OfferModel.create(offer);
    await expect(OfferModel.create({ ...offer, version: 2 })).rejects.toMatchObject({ code: 11000 });
  });

  it("enforces one application per gig and artist", async () => {
    const [artist, client] = await Promise.all([
      seedUser({ clerkUserId: "applicant", roles: ["artist"] }),
      seedUser({ clerkUserId: "gig-owner", roles: ["client"] }),
    ]);
    const profile = await ArtistProfileModel.create({
      userId: artist._id,
      slug: "applicant",
      displayName: "Applicant",
      primaryCategory: "music-and-bands",
      city: "Mumbai",
    });
    const gig = await GigModel.create({
      clientId: client._id,
      title: "Test gig",
      category: "music-and-bands",
      description: "Test event",
      city: "Mumbai",
      venueType: "indoor",
      eventDate: "2027-01-01",
      startTime: "09:00",
      durationHours: 2,
      budgetMinPaise: 0,
      budgetMaxPaise: 10_000,
      expiresAt: new Date(Date.now() + 60_000),
    });
    expect(gig.eventDate).toBe("2027-01-01");
    expect(gig.eventStartsAt.toISOString()).toBe("2027-01-01T03:30:00.000Z");
    const application = { gigId: gig._id, artistId: profile._id, quotePaise: 10_000 };
    await ApplicationModel.create(application);
    await expect(ApplicationModel.create(application)).rejects.toMatchObject({ code: 11000 });
  });

  it("enforces provider event idempotency", async () => {
    const event = {
      provider: "razorpay",
      eventId: "evt_test_1",
      type: "payment.captured",
      payloadHash: "a".repeat(64),
    };
    await WebhookEventModel.create(event);
    await expect(WebhookEventModel.create(event)).rejects.toMatchObject({ code: 11000 });
  });
});

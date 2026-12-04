import { computeBookingFees } from "../../../src/domain/fees";
import { istDateOnly } from "../../../src/domain/availability";
import type { BookingLifecycleStatus } from "../../../src/types/marketplace";
import type { AuthenticatedUser } from "../middleware/auth";
import { ArtistProfileModel, BookingModel, ConversationModel } from "../models/Marketplace";
import { seedUser } from "./helpers";

export const HOUR = 60 * 60 * 1_000;

/** Booking records store an IST date and time; `eventStartsAt` is derived from them. */
export function istSlot(at: Date): { eventDate: string; eventTime: string } {
  const eventTime = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(at);
  return { eventDate: istDateOnly(at), eventTime };
}

let sequence = 0;

export async function seedPair() {
  const suffix = ++sequence;
  const artist = await seedUser({
    clerkUserId: `booking-artist-${suffix}`,
    email: `artist-${suffix}@example.test`,
    name: "Meera Artist",
    roles: ["artist"],
  });
  const client = await seedUser({
    clerkUserId: `booking-client-${suffix}`,
    email: `client-${suffix}@example.test`,
    name: "Riya Client",
    roles: ["client"],
  });
  const profile = await ArtistProfileModel.create({
    userId: artist._id,
    slug: `booking-artist-${suffix}`,
    displayName: "Meera Live",
    primaryCategory: "music-and-bands",
    city: "Mumbai",
    status: "published",
  });
  return { artist, client, profile };
}

export type Pair = Awaited<ReturnType<typeof seedPair>>;

export async function seedBooking(
  pair: Pair,
  status: BookingLifecycleStatus,
  startsAt: Date,
  extra: Record<string, unknown> = {},
) {
  return BookingModel.create({
    artistId: pair.artist._id,
    clientId: pair.client._id,
    status,
    ...istSlot(startsAt),
    eventStartsAt: startsAt,
    city: "Mumbai",
    agreedPaise: 200_000,
    feeSnapshot: computeBookingFees(200_000),
    ...extra,
  });
}

export async function seedConversation(pair: Pair, bookingId: unknown, contactsUnlocked = false) {
  return ConversationModel.create({
    participants: [pair.artist._id, pair.client._id],
    context: { type: "booking", refId: bookingId },
    contactsUnlocked,
  });
}

export function asActor(
  user: { _id: unknown; clerkUserId: string },
  role: "artist" | "client",
): AuthenticatedUser {
  return { id: String(user._id), clerkUserId: user.clerkUserId, roles: [role], activeRole: role, status: "active", isAdmin: false };
}

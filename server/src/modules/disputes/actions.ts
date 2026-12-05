import { trusted } from "../../lib/db";
import { Types, type ClientSession } from "mongoose";
import { canOpenDispute } from "../../../../src/domain/bookings";
import { MAX_DISPUTE_EVIDENCE } from "../../../../src/domain/disputes";
import type { BookingLifecycleStatus } from "../../../../src/types/marketplace";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import { DisputeModel, MediaAssetModel, PayoutModel } from "../../models/Marketplace";
import { notify } from "../notifications";
import { alertAdmins } from "../payments/alerts";
import {
  applyTransition,
  inTransaction,
  loadParticipantBooking,
  maskForParticipants,
  postBookingMessage,
} from "../bookings/lifecycle";

/** What participants do about a dispute. Staff decisions are in ./decide. */

const MAX_STATEMENTS = 10;

export interface DisputeInput {
  bookingId: string;
  details: string;
  evidenceIds: string[];
}

function checkedDetails(details: string): string {
  const text = details.trim();
  if (text.length < 5 || text.length > 2_000) {
    throw new DomainError("invalid_input", "Describe what happened in 5 to 2,000 characters.");
  }
  return text;
}

/** Only the sender's own, confirmed evidence uploads for this booking. */
async function evidenceFor(user: AuthenticatedUser, bookingId: string, ids: string[], session: ClientSession) {
  const unique = [...new Set(ids)];
  if (unique.length > MAX_DISPUTE_EVIDENCE) {
    throw new DomainError("invalid_input", `Attach up to ${MAX_DISPUTE_EVIDENCE} images.`);
  }
  if (!unique.length) return [];
  const assets = await MediaAssetModel.find({
    publicId: trusted({ $in: unique }),
    ownerId: new Types.ObjectId(user.id),
    purpose: "disputeEvidence",
    contextId: bookingId,
    resourceType: "image",
    status: "linked",
  }).select("publicId url").session(session).lean<{ publicId: string; url: string }[]>().exec();
  if (assets.length !== unique.length) {
    throw new DomainError("invalid_input", "One of those images couldn't be attached. Upload it again.");
  }
  return assets.map(({ publicId, url }) => ({ publicId, url }));
}

/** Freezes the payout: a disputed booking is never releasable, and a queued one leaves the queue. */
export async function openDispute(
  user: AuthenticatedUser,
  input: DisputeInput & { reason: string },
  now = new Date(),
): Promise<{ status: "disputed" }> {
  const details = checkedDetails(input.details);
  const reason = input.reason.trim();
  if (reason.length < 3 || reason.length > 160) throw new DomainError("invalid_input", "Say briefly what the problem is.");

  return inTransaction(async (session) => {
    const { booking, role } = await loadParticipantBooking(user, input.bookingId, session);
    const existing = await DisputeModel.findOne({ bookingId: booking._id }).session(session).exec();
    if (booking.status === "disputed") {
      // A repeated submit by the same person.
      if (existing && String(existing.openedBy) === user.id) return { status: "disputed" as const };
      throw new DomainError("conflict", "A dispute is already open. Add your side to it instead.");
    }
    if (existing) throw new DomainError("conflict", "This booking's dispute has already been decided. Contact support.");
    if (!canOpenDispute({ status: booking.status as BookingLifecycleStatus, eventStartsAt: booking.eventStartsAt }, now)) {
      throw new DomainError("invalid_transition", "A dispute can be raised once the event is under way, up to 7 days after it.");
    }

    const evidence = await evidenceFor(user, input.bookingId, input.evidenceIds, session);
    const shared = await maskForParticipants(booking, reason, session);
    applyTransition(booking, "disputed", { actor: role, actorId: user.id, now, reason: shared });
    await booking.save({ session });
    await DisputeModel.create([{
      bookingId: booking._id,
      openedBy: new Types.ObjectId(user.id),
      reason,
      statements: [{ userId: new Types.ObjectId(user.id), role, details, evidence, at: now }],
    }], { session });
    await PayoutModel.updateOne(
      { bookingId: booking._id, status: "pending_manual" },
      { $set: { status: "releasable" } },
      { session },
    ).exec();

    const otherId = role === "artist" ? booking.clientId : booking.artistId;
    const body = `The ${role} raised a dispute: ${shared} Payment to the artist is on hold while Cultgig reviews it.`;
    await postBookingMessage(booking, body, [otherId], session);
    await notify({
      userId: String(otherId),
      type: "dispute_opened",
      title: "A dispute was raised on your booking",
      body: "Add your side from the booking page.",
      link: `/bookings/${input.bookingId}`,
      dedupeKey: `booking:${input.bookingId}:disputed`,
      session,
    });
    await alertAdmins({
      key: `dispute:${input.bookingId}`,
      title: "A dispute needs a decision",
      message: "A participant raised a dispute.",
      bookingId: booking._id,
      session,
    });
    return { status: "disputed" as const };
  });
}

/** Either participant's account and evidence, for staff to read. */
export async function respondToDispute(user: AuthenticatedUser, input: DisputeInput, now = new Date()): Promise<{ added: true }> {
  const details = checkedDetails(input.details);
  return inTransaction(async (session) => {
    const { booking, role } = await loadParticipantBooking(user, input.bookingId, session);
    if (booking.status !== "disputed") throw new DomainError("invalid_transition", "There is no open dispute on this booking.");
    const evidence = await evidenceFor(user, input.bookingId, input.evidenceIds, session);
    // A dispute raised through "Report a problem" has no record until someone adds to it.
    const dispute = await DisputeModel.findOne({ bookingId: booking._id }).session(session).exec()
      ?? new DisputeModel({ bookingId: booking._id, openedBy: new Types.ObjectId(user.id), reason: "Reported problem" });
    if (dispute.statements.length >= MAX_STATEMENTS) {
      throw new DomainError("conflict", "That's the most that can be added here. Send anything else to support.");
    }
    dispute.statements.push({ userId: new Types.ObjectId(user.id), role, details, evidence, at: now });
    await dispute.save({ session });
    return { added: true as const };
  });
}

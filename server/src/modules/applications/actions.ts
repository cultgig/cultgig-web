import { trusted } from "../../lib/db";
import { createHash } from "node:crypto";
import { startSession, Types, type ClientSession } from "mongoose";
import {
  assertApplicationDraft,
  DAILY_APPLICATION_LIMIT,
  dailyApplicationLimit,
  DUPLICATE_APPLICATION_MESSAGE,
  IDENTICAL_NOTE_LIMIT,
  IDENTICAL_NOTE_MESSAGE,
  normaliseCoverNote,
} from "../../../../src/domain/applications";
import { istDateOnly } from "../../../../src/domain/availability";
import { computeBookingFees } from "../../../../src/domain/fees";
import {
  APPLICATION_DECLINE_REASONS,
  assertApplicationTransition,
  assertCanApply,
  type ApplicationDeclineReason,
} from "../../../../src/domain/gigs";
import { formatPaise } from "../../../../src/domain/money";
import { OFFER_EXPIRY_HOURS } from "../../../../src/domain/timers";
import type { ApplicationPage } from "../../../../src/services/backend/types";
import type { ApplicationStatus, GigApplication } from "../../../../src/types/marketplace";
import { DomainError } from "../../lib/errors";
import type { AuthenticatedUser } from "../../middleware/auth";
import {
  ApplicationModel,
  ApplicationQuotaModel,
  ArtistProfileModel,
  BookingModel,
  ConversationModel,
  GigModel,
  MessageModel,
  OfferModel,
  ReportModel,
  ServiceModel,
} from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import { assertOwns } from "../../rpc/ownership";
import { availabilityData } from "../availability/actions";
import { notify } from "../notifications";
import { isBlockedBy } from "../safety/blocks";

const PAGE_SIZE = 20;
const STATUSES: readonly ApplicationStatus[] = ["submitted", "shortlisted", "in_negotiation", "accepted", "declined", "withdrawn"];
const OPEN_STATUSES: readonly ApplicationStatus[] = ["submitted", "shortlisted", "in_negotiation"];

const DATE_PROBLEMS = {
  past: "The event date has already passed.",
  lead_time: "The event date is sooner than the notice period on your calendar.",
  weekday_off: "You've marked that weekday as unavailable.",
  blocked: "You've blocked the event date on your calendar.",
  fully_booked: "You're already fully booked on the event date.",
} as const;

export interface ApplyInput {
  gigId: string;
  coverNote: string;
  quotePaise: number;
  serviceId?: string;
}

async function inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
}

async function ownProfile(user: AuthenticatedUser) {
  const profile = await ArtistProfileModel.findOne({ userId: new Types.ObjectId(user.id) })
    .select("_id userId displayName status").lean().exec();
  if (!profile) throw new DomainError("not_found", "Your artist profile could not be found.");
  return profile;
}

/** Records a message in the thread and marks it unread for the other person. */
async function postSystemMessage(
  conversationId: Types.ObjectId,
  recipientId: Types.ObjectId,
  body: string,
  session: ClientSession,
) {
  const [message] = await MessageModel.create([{ conversationId, kind: "system", system: true, body }], { session });
  await ConversationModel.updateOne(
    { _id: conversationId },
    {
      $set: { lastMessageAt: message!.createdAt, lastMessagePreview: body.slice(0, 240) },
      $inc: { [`unread.${String(recipientId)}`]: 1 },
    },
    { session },
  ).exec();
}

class IdenticalNoteError extends DomainError {
  constructor() {
    super("rate_limited", IDENTICAL_NOTE_MESSAGE);
  }
}

/** One open flag per person is enough for staff to look. */
async function flagIdenticalNotes(userId: Types.ObjectId): Promise<void> {
  const flag = { targetType: "user", targetId: userId, reason: "spam_identical_applications", status: "open" };
  await ReportModel.updateOne(
    flag,
    { $setOnInsert: { ...flag, reporterId: userId, automatic: true, details: "Automatic: the same application note was sent to several gigs within 24 hours." } },
    { upsert: true },
  ).exec();
}

export async function applyToGig(user: AuthenticatedUser, input: ApplyInput, now = new Date()): Promise<GigApplication> {
  const artistUserId = new Types.ObjectId(user.id);
  const profile = await ownProfile(user);
  if (profile.status !== "published") {
    throw new DomainError("invalid_transition", "Publish your artist profile before applying to gigs.");
  }

  const gig = await GigModel.findById(input.gigId)
    .select("_id clientId title city eventDate startTime status expiresAt").lean().exec();
  const client = gig
    ? await UserModel.findOne({ _id: gig.clientId, status: "active" }).select("_id").lean().exec()
    : null;
  if (!gig || !client || gig.status === "draft" || await isBlockedBy(gig.clientId, artistUserId)) {
    throw new DomainError("not_found", "This gig isn't available.");
  }

  const existing = await ApplicationModel.exists({ gigId: gig._id, artistId: profile._id });
  assertCanApply({
    gig: {
      id: String(gig._id),
      clientId: String(gig.clientId),
      status: gig.status,
      applicationDeadline: gig.expiresAt.toISOString(),
    },
    artistProfileId: String(profile._id),
    artistUserId: user.id,
    existing: existing ? [{ gigId: String(gig._id), artistProfileId: String(profile._id) }] : [],
    today: now.toISOString(),
  });

  const coverNote = input.coverNote.trim();
  assertApplicationDraft({ coverNote, quotePaise: input.quotePaise });

  const serviceId = input.serviceId ? new Types.ObjectId(input.serviceId) : undefined;
  if (serviceId && !(await ServiceModel.exists({ _id: serviceId, artistId: profile._id, isActive: true }))) {
    throw new DomainError("invalid_input", "Choose one of your active services.");
  }

  const { dates } = await availabilityData(profile._id, artistUserId, { from: gig.eventDate, to: gig.eventDate });
  const date = dates[0]!;
  if (!date.available) throw new DomainError("conflict", DATE_PROBLEMS[date.reason!]);

  const fees = computeBookingFees(input.quotePaise);
  const account = await UserModel.findById(artistUserId).select("createdAt").lean<{ createdAt: Date }>().exec();
  const dailyLimit = dailyApplicationLimit(account?.createdAt ?? now, now);
  const coverNoteHash = createHash("sha256").update(normaliseCoverNote(coverNote)).digest("hex");
  const quota = { artistId: profile._id, day: istDateOnly(now) };
  // Created outside the transaction: two first-time upserts inside one would abort instead of retrying.
  await ApplicationQuotaModel.updateOne(quota, { $setOnInsert: { ...quota, count: 0 } }, { upsert: true })
    .exec()
    .catch((error: unknown) => { if ((error as { code?: number }).code !== 11000) throw error; });

  try {
    return await inTransaction(async (session) => {
      const counted = await ApplicationQuotaModel.updateOne(
        { ...quota, count: trusted({ $lt: dailyLimit }) },
        { $inc: { count: 1 } },
        { session },
      ).exec();
      if (!counted.modifiedCount) {
        const why = dailyLimit < DAILY_APPLICATION_LIMIT ? " while your account is less than a day old" : "";
        throw new DomainError("rate_limited", `You can send up to ${dailyLimit} applications a day${why}. Try again tomorrow.`);
      }

      // The quota write above makes one artist's concurrent applications take turns here.
      const sameNote = await ApplicationModel.countDocuments({
        artistId: profile._id,
        coverNoteHash,
        createdAt: trusted({ $gte: new Date(Date.now() - 24 * 3_600_000) }),
      }).session(session).exec();
      if (sameNote >= IDENTICAL_NOTE_LIMIT) throw new IdenticalNoteError();

      const [application] = await ApplicationModel.create([{
        gigId: gig._id,
        artistId: profile._id,
        coverNote,
        coverNoteHash,
        quotePaise: input.quotePaise,
        serviceId,
        status: "submitted",
      }], { session });

      const [booking] = await BookingModel.create([{
        artistId: artistUserId,
        clientId: gig.clientId,
        gigId: gig._id,
        applicationId: application!._id,
        serviceId,
        status: "proposal_received",
        eventDate: gig.eventDate,
        eventTime: gig.startTime,
        // Derived again from the date and time by the model's validate hook.
        eventStartsAt: now,
        city: gig.city,
        agreedPaise: input.quotePaise,
        feeSnapshot: fees,
      }], { session });

      const expiresAt = new Date(now.valueOf() + OFFER_EXPIRY_HOURS * 3_600_000);
      await OfferModel.create([{
        bookingId: booking!._id,
        version: 1,
        fromRole: "artist",
        amountPaise: input.quotePaise,
        message: coverNote,
        status: "pending",
        expiresAt,
      }], { session });

      const [conversation] = await ConversationModel.create([{
        participants: [artistUserId, gig.clientId],
        context: { type: "booking", refId: booking!._id },
      }], { session });

      await postSystemMessage(
        conversation!._id,
        gig.clientId,
        `${profile.displayName} applied to "${gig.title}" with a quote of ${formatPaise(input.quotePaise)}`,
        session,
      );

      await notify({
        userId: String(gig.clientId),
        type: "application_received",
        title: `New application from ${profile.displayName}`.slice(0, 160),
        body: `${gig.title} · quote ${formatPaise(input.quotePaise)}`.slice(0, 1_000),
        link: `/client/gigs/${String(gig._id)}`,
        dedupeKey: `application:${String(application!._id)}:submitted`,
        session,
      });

      return {
        id: String(application!._id),
        gigId: String(gig._id),
        artistProfileId: String(profile._id),
        artistUserId: user.clerkUserId,
        message: coverNote,
        quotedAmountPaise: input.quotePaise,
        scopeSummary: "",
        portfolioItemIds: [],
        availabilityConfirmed: true,
        travelCostPaise: 0,
        equipmentNotes: "",
        validUntil: expiresAt.toISOString(),
        status: "submitted" as const,
        conversationId: String(conversation!._id),
        createdAt: application!.createdAt.toISOString(),
        updatedAt: application!.updatedAt.toISOString(),
      };
    });
  } catch (error) {
    // Written here because the transaction that found it was rolled back.
    if (error instanceof IdenticalNoteError) await flagIdenticalNotes(artistUserId);
    const duplicate = error as { code?: number; keyPattern?: Record<string, unknown> };
    if (duplicate.code === 11000 && duplicate.keyPattern?.gigId) {
      throw new DomainError("duplicate", DUPLICATE_APPLICATION_MESSAGE);
    }
    throw error;
  }
}

export async function withdrawApplication(user: AuthenticatedUser, applicationId: string) {
  const found = await ApplicationModel.findById(applicationId).select("_id artistId gigId").lean().exec();
  if (!found) throw new DomainError("not_found", "The requested resource could not be found.");
  const profile = await ArtistProfileModel.findById(found.artistId).select("userId displayName").lean().exec();
  if (!profile) throw new DomainError("not_found", "The requested resource could not be found.");
  assertOwns({ ownerUserId: profile.userId }, user);
  const gig = await GigModel.findById(found.gigId).select("clientId title").lean().exec();

  await inTransaction(async (session) => {
    const application = await ApplicationModel.findById(found._id).select("status").session(session).lean().exec();
    if (!application) throw new DomainError("not_found", "The requested resource could not be found.");
    const booking = await BookingModel.findOne({ applicationId: found._id }).select("_id").session(session).lean().exec();
    if (booking && await OfferModel.exists({ bookingId: booking._id, status: "accepted" }).session(session)) {
      throw new DomainError("already_accepted", "An offer has already been accepted, so this application can't be withdrawn.");
    }
    assertApplicationTransition(application.status, "withdrawn", "artist");

    await ApplicationModel.updateOne({ _id: found._id }, { $set: { status: "withdrawn" } }, { session }).exec();

    const conversation = booking
      ? await ConversationModel.findOne({ "context.refId": booking._id, participants: profile.userId })
        .select("_id").session(session).lean().exec()
      : null;
    if (booking) {
      await OfferModel.updateMany({ bookingId: booking._id, status: "pending" }, { $set: { status: "withdrawn" } }, { session }).exec();
    }
    if (!gig) return;
    if (conversation) {
      await postSystemMessage(conversation._id, gig.clientId, `${profile.displayName} withdrew this application`, session);
    }
    await notify({
      userId: String(gig.clientId),
      type: "application",
      title: `${profile.displayName} withdrew their application`.slice(0, 160),
      body: gig.title,
      link: `/client/gigs/${String(found.gigId)}`,
      dedupeKey: `application:${String(found._id)}:withdrawn`,
      session,
    });
  });
  return { withdrawn: true as const };
}

function decodeCursor(cursor: string): { createdAt: Date; id: Types.ObjectId } {
  const [createdAt, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const date = new Date(createdAt ?? "");
  if (!id || !Types.ObjectId.isValid(id) || Number.isNaN(date.valueOf())) {
    throw new DomainError("invalid_input", "This list has changed. Refresh and try again.");
  }
  return { createdAt: date, id: new Types.ObjectId(id) };
}

export async function listMyApplications(
  user: AuthenticatedUser,
  input: { status?: ApplicationStatus; cursor?: string } = {},
): Promise<ApplicationPage> {
  const profile = await ownProfile(user);
  const cursor = input.cursor ? decodeCursor(input.cursor) : null;
  const [rows, grouped] = await Promise.all([
    ApplicationModel.find({
      artistId: profile._id,
      ...(input.status ? { status: input.status } : {}),
      ...(cursor ? { $or: [{ createdAt: trusted({ $lt: cursor.createdAt }) }, { createdAt: cursor.createdAt, _id: trusted({ $lt: cursor.id }) }] } : {}),
    }).sort({ createdAt: -1, _id: -1 }).limit(PAGE_SIZE + 1).lean().exec(),
    ApplicationModel.aggregate<{ _id: ApplicationStatus; count: number }>([
      { $match: { artistId: profile._id } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
  ]);
  const page = rows.slice(0, PAGE_SIZE);

  const [gigs, bookings] = await Promise.all([
    GigModel.find({ _id: trusted({ $in: page.map((row) => row.gigId) }) })
      .select("_id clientId title eventDate city status").lean().exec(),
    BookingModel.find({ applicationId: trusted({ $in: page.map((row) => row._id) }) })
      .select("_id applicationId").lean().exec(),
  ]);
  const [clients, conversations] = await Promise.all([
    UserModel.find({ _id: trusted({ $in: gigs.map((gig) => gig.clientId) }) }).select("_id name").lean().exec(),
    ConversationModel.find({ participants: new Types.ObjectId(user.id), "context.refId": trusted({ $in: bookings.map((b) => b._id) }) })
      .select("_id context lastMessageAt").lean().exec(),
  ]);
  const gigById = new Map(gigs.map((gig) => [String(gig._id), gig]));
  const clientNames = new Map(clients.map((client) => [String(client._id), client.name]));
  const conversationByBooking = new Map(conversations.map((c) => [String(c.context.refId), c]));
  const conversationByApplication = new Map(
    bookings.map((b) => [String(b.applicationId), conversationByBooking.get(String(b._id))]),
  );

  const counts = Object.fromEntries(STATUSES.map((status) => [status, 0])) as ApplicationPage["counts"];
  for (const group of grouped) counts[group._id] = group.count;

  const last = page.at(-1);
  return {
    items: page.map((row) => {
      const gig = gigById.get(String(row.gigId));
      const conversation = conversationByApplication.get(String(row._id));
      const lastActivity = Math.max(row.updatedAt.valueOf(), conversation?.lastMessageAt?.valueOf() ?? 0);
      const status = row.status as ApplicationStatus;
      return {
        id: String(row._id),
        gigId: String(row.gigId),
        gig: gig ? {
          title: gig.title,
          eventDate: gig.eventDate,
          city: gig.city,
          clientDisplayName: clientNames.get(String(gig.clientId))?.split(/\s+/)[0] || "Client",
        } : null,
        coverNote: row.coverNote,
        quotePaise: row.quotePaise,
        status,
        conversationId: conversation ? String(conversation._id) : null,
        canWithdraw: OPEN_STATUSES.includes(status),
        createdAt: row.createdAt.toISOString(),
        lastActivityAt: new Date(lastActivity).toISOString(),
      };
    }),
    nextCursor: rows.length > PAGE_SIZE && last
      ? Buffer.from(`${last.createdAt.toISOString()}|${String(last._id)}`).toString("base64url")
      : null,
    counts,
  };
}

export async function setApplicationStatus(
  user: AuthenticatedUser,
  applicationId: string,
  status: "shortlisted" | "declined",
  reason?: ApplicationDeclineReason,
): Promise<void> {
  if (!Types.ObjectId.isValid(applicationId)) throw new DomainError("not_found", "Application not found.");
  if (status === "declined" && !reason) {
    throw new DomainError("invalid_input", "Choose a reason before declining this application.");
  }
  const application = await ApplicationModel.findById(applicationId).exec();
  if (!application) throw new DomainError("not_found", "Application not found.");
  const [gig, artist] = await Promise.all([
    GigModel.findById(application.gigId).select("_id clientId title").lean().exec(),
    ArtistProfileModel.findById(application.artistId).select("_id userId").lean().exec(),
  ]);
  if (!gig || !artist) throw new DomainError("not_found", "Application not found.");
  assertOwns({ ownerUserId: gig.clientId }, user);
  if (!["submitted", "shortlisted"].includes(application.status)) {
    throw new DomainError("invalid_transition", "Only submitted or shortlisted applications can be changed here.");
  }
  if (application.status === status) return;
  assertApplicationTransition(application.status as ApplicationStatus, status, "client");
  application.status = status;
  await application.save();

  const messages: Record<ApplicationDeclineReason, string> = {
    budget: "The client decided the budget wasn't the right fit this time.",
    style: "The client decided this event wasn't the right style fit this time.",
    availability: "The client chose an artist whose availability better matched the event.",
    chose_someone_else: "The client has chosen another artist for this event.",
    other: "The client decided not to move forward with this application.",
  };
  await notify({
    userId: String(artist.userId),
    type: status === "shortlisted" ? "application_shortlisted" : "application",
    title: status === "shortlisted" ? "You've been shortlisted" : "Application update",
    body: status === "shortlisted"
      ? `The client shortlisted you for "${gig.title}".`
      : messages[reason!],
    link: "/artist/applications",
    dedupeKey: `application:${String(application._id)}:${status}`,
    email: false,
  });
}

export async function openApplicationConversation(user: AuthenticatedUser, applicationId: string): Promise<string> {
  if (!Types.ObjectId.isValid(applicationId)) throw new DomainError("not_found", "Application not found.");
  const application = await ApplicationModel.findById(applicationId).select("_id gigId artistId status").lean().exec();
  if (!application) throw new DomainError("not_found", "Application not found.");
  const gig = await GigModel.findById(application.gigId).select("_id clientId").lean().exec();
  if (!gig) throw new DomainError("not_found", "Application not found.");
  assertOwns({ ownerUserId: gig.clientId }, user);
  if (application.status === "declined" || application.status === "withdrawn") {
    throw new DomainError("invalid_transition", "This application is closed.");
  }
  const booking = await BookingModel.findOne({ applicationId: application._id })
    .select("_id artistId clientId")
    .lean()
    .exec();
  if (!booking || String(booking.clientId) !== user.id) {
    throw new DomainError("not_found", "The application conversation could not be found.");
  }
  const participants = [booking.artistId, booking.clientId];
  const findConversation = () => ConversationModel.findOne({
    participants: new Types.ObjectId(user.id),
    "context.type": "booking",
    "context.refId": booking._id,
  }).select("_id").lean().exec();
  const existing = await findConversation();
  if (existing) return String(existing._id);
  try {
    const [conversation] = await ConversationModel.create([{
      participants,
      context: { type: "booking", refId: booking._id },
    }]);
    return String(conversation!._id);
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      const concurrent = await findConversation();
      if (concurrent) return String(concurrent._id);
    }
    throw error;
  }
}

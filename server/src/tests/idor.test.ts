/**
 * Permission matrix for every action that takes an id or slug: user B, holding both marketplace
 * roles, tries each one against user A's records. Nothing of A's may come back, and nothing at
 * all may change.
 */
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createApp } from "../app";
import { indexModels } from "../models";
import {
  ApplicationModel,
  ArtistProfileModel,
  ChatAbuseQueueModel,
  ConversationModel,
  GigModel,
  InquiryModel,
  MediaAssetModel,
  MessageModel,
  NotificationModel,
  OfferModel,
  PayoutModel,
  PortfolioItemModel,
  ReportModel,
  ReviewModel,
  ServiceModel,
} from "../models/Marketplace";
import type { RazorpayGateway } from "../modules/payments/gateway";
import { actionRegistry } from "../rpc/registry";
import { resetRpcRateLimitsForTests } from "../rpc/router";
import { HOUR, seedBooking, seedPair, type Pair } from "./bookingFixtures";
import { clearCollections, createFakeAuthSession, seedUser } from "./helpers";

const SECRET = "victim-secret";
const fakeAuth = createFakeAuthSession();
// Payments "on", with a gateway that fails the test if any attempt gets as far as using it.
const gateway = new Proxy({}, { get: () => () => { throw new Error("The gateway must not be reached."); } }) as unknown as RazorpayGateway;
const app = createApp({ authDependencies: fakeAuth.authDependencies, paymentGateway: gateway });

/** Property names that point at a record. */
const REFERENCE = /(^id$|Id$|Ids$|^slug$)/;

function referencePaths(schema: z.ZodType): string[] {
  const found = new Set<string>();
  const walk = (node: any, path: string) => {
    if (!node || typeof node !== "object") return;
    for (const [key, child] of Object.entries<any>(node.properties ?? {})) {
      const next = path ? `${path}.${key}` : key;
      if (REFERENCE.test(key)) found.add(next);
      walk(child, next);
    }
    if (node.items) walk(node.items, path);
    for (const key of ["anyOf", "oneOf", "allOf"]) for (const child of node[key] ?? []) walk(child, path);
  };
  walk(z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }), "");
  return [...found];
}

async function seedVictim() {
  const pair = await seedPair();
  const hiddenArtist = await seedUser({ clerkUserId: "victim-hidden-artist", name: `${SECRET} Hidden`, email: `${SECRET}@example.test`, roles: ["artist"] });
  const hidden = await ArtistProfileModel.create({
    userId: hiddenArtist._id, slug: "victim-hidden", displayName: `${SECRET} draft`, primaryCategory: "music-and-bands", city: "Mumbai", status: "draft",
  });
  const gigFields = {
    clientId: pair.client._id, title: `${SECRET} gig`, category: "music-and-bands", description: `${SECRET} description`, city: "Mumbai",
    venueType: "indoor", eventDate: "2099-01-15", startTime: "18:00", durationHours: 3, budgetMinPaise: 500_000, budgetMaxPaise: 900_000,
    expiresAt: new Date(Date.now() + 24 * HOUR),
  };
  const [draftGig, openGig] = await Promise.all([
    GigModel.create({ ...gigFields, status: "draft" }),
    // Open gigs, a published profile's services and portfolio, and shown reviews are public.
    GigModel.create({ ...gigFields, title: "Public gig", description: "Open to artists", status: "open" }),
  ]);
  const service = await ServiceModel.create({
    artistId: pair.profile._id, title: "Public service", category: "music-and-bands", basePricePaise: 25_000, unit: "per_event", durationMinutes: 60,
  });
  const application = await ApplicationModel.create({ gigId: openGig._id, artistId: pair.profile._id, coverNote: `${SECRET} cover note`, quotePaise: 700_000 });
  const booking = await seedBooking(pair, "confirmed", new Date(Date.now() + 48 * HOUR), { venue: `${SECRET} venue` });
  const conversation = await ConversationModel.create({ participants: [pair.artist._id, pair.client._id], context: { type: "booking", refId: booking._id } });
  const message = await MessageModel.create({ conversationId: conversation._id, senderId: pair.client._id, body: `${SECRET} message` });
  const offer = await OfferModel.create({ bookingId: booking._id, version: 1, fromRole: "artist", amountPaise: 200_000, message: `${SECRET} offer`, status: "pending", expiresAt: new Date(Date.now() + 24 * HOUR) });
  const payout = await PayoutModel.create({ bookingId: booking._id, artistId: pair.artist._id, amountPaise: 180_000, mode: "manual", status: "pending_manual" });
  const inquiry = await InquiryModel.create({
    artistId: pair.profile._id, clientId: pair.client._id, eventTitle: `${SECRET} inquiry`, eventType: "Wedding", eventDate: "2099-01-15", city: "Mumbai",
    message: `${SECRET} inquiry message`, status: "open", expiresAt: new Date(Date.now() + 24 * HOUR),
  });
  const asset = await MediaAssetModel.create({
    ownerId: pair.artist._id, publicId: `${SECRET}/asset`, purpose: "chatImage", resourceType: "image", status: "linked",
    url: "https://res.cloudinary.com/demo/image/upload/victim.jpg", contextId: String(conversation._id), bytes: 10, mime: "image/jpeg",
  });
  const item = await PortfolioItemModel.create({ artistId: pair.profile._id, kind: "link", url: "https://youtu.be/abc", title: "Public item", order: 0, status: "active", ownershipConfirmed: true });
  const review = await ReviewModel.create({ bookingId: booking._id, artistId: pair.artist._id, clientId: pair.client._id, rating: 5, text: "Public review", status: "visible" });
  const notification = await NotificationModel.create({ userId: pair.artist._id, type: "system", title: `${SECRET} notice`, body: "Private", link: "/notifications" });
  const report = await ReportModel.create({ reporterId: pair.client._id, targetType: "booking", targetId: booking._id, reason: `${SECRET} report` });
  const flag = await ChatAbuseQueueModel.create({ conversationId: conversation._id, userId: pair.client._id, strikeCount: 3, cooldownUntil: new Date() });
  const id = (record: { _id: unknown }) => String(record._id);
  return {
    pair, hidden, asset,
    draftGig: id(draftGig), openGig: id(openGig), service: id(service), application: id(application), booking: id(booking),
    conversation: id(conversation), message: id(message), offer: id(offer), payout: id(payout), inquiry: id(inquiry), item: id(item),
    review: id(review), notification: id(notification), report: id(report), flag: id(flag),
  };
}

type Victim = Awaited<ReturnType<typeof seedVictim>>;

interface Attempt {
  input: (victim: Victim, attacker: Pair) => unknown;
  /** Defaults to refused: 403, or 404 where even existence is concealed. */
  status?: number[];
}

const attempt = (input: Attempt["input"], ...status: number[]): Attempt => ({ input, status: status.length ? status : undefined });
const range = { from: "2099-01-01", to: "2099-01-31" };
const cursorAt = (id: string) => ({ createdAt: new Date().toISOString(), id });
const offerInput = (v: Victim) => ({ offerId: v.offer, version: 1 });
const draft = { amountPaise: 100_000, eventDate: "2099-01-15", duration: "1h", deliverables: "Set", inclusions: [], exclusions: [], travelNotes: "", cancellationTerms: "", validUntil: "" };
// Not set up in this process (no Cloudinary) or not built yet: refused before anything happens.
const UNAVAILABLE = 503;

const ATTEMPTS: Record<string, Attempt[]> = {
  cancelMedia: [attempt((v) => ({ publicId: v.asset.publicId }))],
  confirmMedia: [attempt((v) => ({ publicId: v.asset.publicId }), 403, 404, UNAVAILABLE)],
  snapshot: [attempt((v) => ({ role: "artist", cursor: { gigs: cursorAt(v.openGig), applications: cursorAt(v.application), bookings: cursorAt(v.booking) } }), 200)],
  getPublicArtist: [attempt((v) => ({ slug: v.hidden.slug })), attempt((v) => ({ slug: v.pair.profile.slug, cursor: cursorAt(v.review) }), 200)],
  getPublicArtistProfile: [attempt((v) => ({ profileId: String(v.hidden._id) })), attempt((v) => ({ profileId: v.hidden.slug }))],
  getPublicAvailability: [attempt((v) => ({ slug: v.hidden.slug, ...range }))],
  checkSlug: [attempt((v) => ({ slug: v.hidden.slug }), 200)],
  saveArtistProfile: [attempt((v) => ({ slug: v.hidden.slug }), 409)],
  getGig: [attempt((v) => ({ gigId: v.draftGig }))],
  getMyGig: [attempt((v) => ({ gigId: v.openGig }), 404)],
  listGigApplicants: [attempt((v) => ({ gigId: v.openGig }), 404)],
  saveOpenGig: [attempt((v) => ({ gigId: v.draftGig }))],
  unsaveGig: [attempt((v) => ({ gigId: v.openGig }), 200)],
  getArtistProfile: [attempt((v) => ({ profileId: String(v.pair.profile._id) }))],
  getService: [attempt((v) => ({ serviceId: v.service }))],
  getApplication: [attempt((v) => ({ applicationId: v.application }))],
  getBooking: [attempt((v) => ({ id: v.booking }))],
  previewCancellation: [attempt((v) => ({ bookingId: v.booking }))],
  confirmCompletion: [attempt((v) => ({ bookingId: v.booking }))],
  markEventStarted: [attempt((v) => ({ id: v.booking }))],
  markEventCompleted: [attempt((v) => ({ id: v.booking }))],
  reportProblem: [attempt((v) => ({ id: v.booking, reason: "Not mine" }))],
  cancelBooking: [attempt((v) => ({ bookingId: v.booking, reason: "Not mine" }))],
  openDispute: [attempt((v) => ({ bookingId: v.booking, reason: "Not mine", details: "Not mine at all", evidenceIds: [v.asset.publicId] }))],
  respondToDispute: [attempt((v) => ({ bookingId: v.booking, details: "Not mine at all" }))],
  adminGetDispute: [attempt((v) => ({ bookingId: v.booking }), 403)],
  adminDecideDispute: [attempt((v) => ({ outcome: "refund", bookingId: v.booking, note: "x" }), 403)],
  adminResolveReport: [attempt((v) => ({ reportId: v.report }), 403)],
  adminDecideReview: [attempt((v) => ({ reportId: v.report, hide: true }), 403)],
  adminReviewTattooProfile: [attempt((v) => ({ reportId: v.report, approve: false }), 403)],
  adminGetChatFlag: [attempt((v) => ({ flagId: v.flag }), 403)],
  adminResolveChatFlag: [attempt((v) => ({ flagId: v.flag }), 403)],
  adminSetSupportTicketStatus: [attempt((v) => ({ ticketId: v.report, status: "resolved" }), 403)],
  createSupportTicket: [attempt((v) => ({ subject: "Not my booking", category: "booking", message: "This booking is not mine but I am asking anyway.", bookingId: v.booking }))],
  adminSetArtistHold: [attempt((v) => ({ artistUserId: String(v.pair.artist._id), action: "suspend" }), 403)],
  revealPayoutMethod: [attempt((v) => ({ payoutId: v.payout }), 403)],
  markPayoutPaid: [attempt((v) => ({ payoutId: v.payout, utr: "UTR123456789" }), 403)],
  retryPayout: [attempt((v) => ({ payoutId: v.payout }), 403)],
  setLinkedAccount: [attempt((v) => ({ artistUserId: String(v.pair.artist._id), accountId: "acc_attacker1", status: "activated" }), 403)],
  savePayoutMethod: [attempt(() => ({ method: { kind: "upi", upiId: "attacker@upi" }, pan: "ABCDE1234F" }), 400, UNAVAILABLE)],
  getPayout: [attempt((v) => ({ payoutId: v.payout }))],
  getCommissionStatement: [attempt((v) => ({ bookingId: v.booking }))],
  getConversationMessages: [attempt((v) => ({ conversationId: v.conversation }), 404)],
  getMessages: [attempt((v) => ({ conversationId: v.conversation }), 404)],
  sendMessage: [
    attempt((v) => ({ conversationId: v.conversation, body: "Hello" }), 404),
  ],
  markConversationRead: [attempt((v) => ({ conversationId: v.conversation }), 404)],
  blockConversation: [attempt((v) => ({ conversationId: v.conversation }), 404)],
  sendOffer: [attempt((v) => ({ conversationId: v.conversation, amountPaise: 100_000, message: "Offer", validityHours: 24 }))],
  acceptOffer: [attempt(offerInput)],
  declineOffer: [attempt(offerInput)],
  withdrawOffer: [attempt((v) => ({ offerId: v.offer }))],
  sendProposal: [attempt((v) => ({ conversationId: v.conversation, draft }))],
  respondToProposal: [attempt((v) => ({ conversationId: v.conversation, proposalId: v.offer, expectedVersion: 1, response: "accept" }))],
  withdrawProposal: [attempt((v) => ({ conversationId: v.conversation, proposalId: v.offer }))],
  transitionBooking: [attempt((v) => ({ bookingId: v.booking, to: "cancelled" }))],
  createPaymentOrder: [attempt((v) => ({ bookingId: v.booking }))],
  getPaymentReceipt: [attempt((v) => ({ bookingId: v.booking }))],
  getService_: [],
  updateService: [attempt((v) => ({ serviceId: v.service, patch: { title: "Taken over" } }))],
  toggleService: [attempt((v) => ({ serviceId: v.service, isActive: false }))],
  deleteService: [attempt((v) => ({ serviceId: v.service }))],
  addPortfolioItem: [attempt((v) => ({ kind: "image", publicId: v.asset.publicId, title: "Stolen", ownershipConfirmed: true }), 403, 404)],
  updatePortfolioItem: [attempt((v) => ({ itemId: v.item, patch: { title: "Taken over" } }))],
  removePortfolioItem: [attempt((v) => ({ itemId: v.item }))],
  setCoverItem: [attempt((v) => ({ itemId: v.item }))],
  // Ids that aren't B's are dropped from B's own (empty) portfolio order.
  reorderPortfolio: [attempt((v) => ({ orderedIds: [v.item] }), 200, 400, 403, 404, 409)],
  // A saved list is the caller's own; an id that is not a published profile saves nothing.
  toggleSavedArtist: [attempt((v) => ({ artistProfileId: String(v.pair.artist._id), saved: true }), 404)],
  saveGig: [
    attempt((v) => ({ gigId: v.draftGig, patch: { title: "Taken over" } })),
    attempt((v) => ({ gigId: v.openGig, patch: { description: "Changed by another user" } })),
  ],
  publishGig: [attempt((v) => ({ gigId: v.draftGig }))],
  deleteGig: [attempt((v) => ({ gigId: v.openGig }))],
  setGigStatus: [attempt((v) => ({ gigId: v.openGig, status: "closed" }), 404)],
  applyToGig: [attempt((v) => ({ gigId: v.draftGig, coverNote: "I would love to play at this event of yours.", quotePaise: 100_000 }))],
  withdrawApplication: [attempt((v) => ({ applicationId: v.application }))],
  setApplicationStatus: [attempt((v) => ({ applicationId: v.application, status: "declined", reason: "other" }), 403)],
  openApplicationConversation: [attempt((v) => ({ applicationId: v.application }), 403)],
  createInquiry: [attempt((v) => ({
    artistProfileId: String(v.hidden._id),
    inquiry: { eventTitle: "Party", eventType: "Wedding", eventDate: "2099-01-15", city: "Mumbai" },
    message: "Are you free on this date?",
  }))],
  respondToInquiry: [attempt((v) => ({ inquiryId: v.inquiry, kind: "ask_question", message: "When?" }), 404)],
  markNotificationRead: [attempt((v) => ({ notificationId: v.notification }))],
  submitReview: [attempt((v) => ({ bookingId: v.booking, rating: 1, text: "Not my booking" }))],
  listMyReviews: [attempt((v) => ({ cursor: cursorAt(v.review) }), 200)],
  listMyClientReviews: [attempt((v) => ({ cursor: cursorAt(v.review) }), 200)],
  replyToReview: [attempt((v) => ({ reviewId: v.review, text: "Taken over" }))],
  reportReview: [attempt((v) => ({ reviewId: v.review, reason: "Not my review" }))],
  report: [
    attempt((v) => ({ targetType: "message", targetId: v.message, reason: "Spam", details: "" }), 404),
    attempt((v) => ({ targetType: "user", targetId: String(v.pair.client._id), reason: "Spam", details: "" }), 404),
    attempt((v) => ({ targetType: "gig", targetId: v.draftGig, reason: "Spam", details: "" }), 404),
    attempt((v) => ({ targetType: "profile", targetId: String(v.hidden._id), reason: "Spam", details: "" }), 404),
  ],
  blockUser: [attempt((v) => ({ userId: String(v.pair.client._id) }), 404)],
};
delete ATTEMPTS.getService_;

let replicaSet: MongoMemoryReplSet;

async function everything(): Promise<string> {
  const collections = await mongoose.connection.db!.collections();
  const dumps = await Promise.all(collections.map(async (collection) => [collection.collectionName, await collection.find().sort({ _id: 1 }).toArray()] as const));
  return JSON.stringify(dumps.filter(([, rows]) => rows.length).sort(([a], [b]) => a.localeCompare(b)));
}

describe("IDOR matrix", () => {
  let victim: Victim;
  let attacker: Pair;
  let headers: { Authorization: string };

  beforeAll(async () => {
    replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replicaSet.getUri(), { dbName: "cultgig-idor-tests" });
    await Promise.all(indexModels.map((model) => model.init()));
    await clearCollections();
    victim = await seedVictim();
    attacker = await seedPair();
    await attacker.artist.updateOne({ $set: { roles: ["artist", "client"] } });
    headers = fakeAuth.authenticate(attacker.artist.clerkUserId);
  }, 120_000);
  beforeEach(resetRpcRateLimitsForTests);
  afterAll(async () => {
    await mongoose.disconnect();
    await replicaSet.stop();
  });

  it("covers every action that takes an id or slug", () => {
    const referencing = Object.values(actionRegistry).filter((action) => referencePaths(action.input).length).map((action) => action.name);
    expect(referencing.filter((name) => !ATTEMPTS[name])).toEqual([]);
    expect(Object.keys(ATTEMPTS).filter((name) => !referencing.includes(name))).toEqual([]);
  });

  it.each(Object.entries(ATTEMPTS).flatMap(([action, list]) => list.map((entry, index) => [action, index + 1, entry] as const)))(
    "%s #%i gives user B nothing of user A's",
    async (action, _index, { input, status }) => {
      const body = { action, input: input(victim, attacker) };
      const before = await everything();
      const response = await request(app).post("/api/rpc").set(headers).send(body);

      expect(status ?? [403, 404], `${action}: ${JSON.stringify(response.body)}`).toContain(response.status);
      expect(JSON.stringify(response.body)).not.toContain(SECRET);
      expect(await everything()).toBe(before);
    },
  );

  it("won't attach another user's image to B's own conversation", async () => {
    const other = await seedPair();
    const conversation = await ConversationModel.create({ participants: [attacker.artist._id, other.client._id], context: { type: "gig", refId: other.profile._id } });
    const response = await request(app).post("/api/rpc").set(headers)
      .send({ action: "sendMessage", input: { conversationId: String(conversation._id), body: "", attachmentIds: [victim.asset.publicId] } });
    expect(response.status).toBe(403);
    expect(await MessageModel.countDocuments({ conversationId: conversation._id })).toBe(0);
  });
});

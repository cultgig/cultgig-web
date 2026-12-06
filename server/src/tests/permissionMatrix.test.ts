import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { env } from "../config/env";
import { actionRegistry } from "../rpc/registry";
import { resetRpcRateLimitsForTests } from "../rpc/router";
import { createFakeAuthSession, seedUser, startTestDatabase, stopTestDatabase } from "./helpers";

/**
 * Who may call each action, written out by hand: changing an action's access means changing this
 * list too. Handlers and input checks are stubbed, so only the gate in the RPC route is measured.
 * Whose record may be touched is covered separately (idor.test.ts).
 */
const ACCESS = {
  anyone: [
    "getPublicArtist", "getPublicArtistProfile", "getPublicAvailability", "getPublicAvailabilityMany", "getSearchFacets", "getSessionUser", "searchArtists", "snapshot",
  ],
  signedIn: [
    "acceptTerms", "addRole", "createSupportTicket", "deleteAccount", "exportMyData", "listNotifications",
    "markAllNotificationsRead", "markAllRead", "markNotificationRead", "me", "report", "requestDeactivation",
    "setActiveRole", "setContactPhone", "updateAccount", "updateNotificationPrefs", "updateSettings",
  ],
  artistOrClient: [
    "acceptOffer", "blockConversation", "cancelBooking", "cancelMedia", "confirmMedia", "declineOffer",
    "getApplication", "getBooking", "getConversationMessages", "getMessages", "listConversations",
    "blockUser", "listMyBookings", "listMyInquiries", "markConversationRead", "openDispute", "reportProblem",
    "respondToDispute", "respondToProposal", "sendMessage", "sendOffer", "sendProposal",
    "transitionBooking", "withdrawOffer", "withdrawProposal",
  ],
  artist: [
    "addPortfolioItem", "applyToGig", "blockDates", "checkSlug", "completeOnboarding",
    "createService", "deleteService", "getArtistDashboard", "getArtistProfile", "getCommissionStatement",
    "getEarningsSummary", "getGig", "getMyArtistProfile", "getMyAvailability", "getOnboarding", "getPayout",
    "getPayoutSettings", "getService", "listEarnings", "listMyApplications",
    "listMyPortfolio", "listMyReviews", "listMyServices", "listOpenGigs", "listSavedGigs",
    "markEventCompleted", "markEventStarted", "publishProfile", "removePortfolioItem", "reorderPortfolio",
    "replyToReview", "reportReview", "respondToInquiry", "saveArtistOnboarding", "saveArtistProfile",
    "saveAvailabilityRules", "saveOnboardingStep", "saveOpenGig", "savePayoutMethod", "setCoverItem",
    "setUnavailableDates", "startPayoutSetup", "toggleService", "unblockDates", "unpublishProfile",
    "unsaveGig", "updateArtistProfile", "updatePortfolioItem", "updateService", "withdrawApplication",
  ],
  client: [
    "confirmCompletion", "createInquiry", "createPaymentOrder", "getPaymentReceipt", "getFirstBookingGuide", "dismissFirstBookingGuide", "deleteGig", "getClientDashboard", "getClientOnboarding", "getMyGig", "listGigApplicants",
    "listMyClientReviews", "listMyGigs", "listSavedArtists", "openApplicationConversation", "publishGig", "saveClientOnboarding", "saveGig",
    "previewCancellation", "setApplicationStatus", "setGigStatus",
    "submitReview", "toggleSavedArtist",
  ],
  admin: [
    "adminDecideDispute", "adminDecideReview", "adminGetChatFlag", "adminGetDispute", "adminGetQuota",
    "adminListChatFlags", "adminListDisputes", "adminListHeldArtists", "adminListReports", "adminListSupportTickets", "adminSetSupportTicketStatus",
    "adminResolveChatFlag", "adminResolveReport", "adminReviewTattooProfile", "adminSetArtistHold",
    "getEmailQuota", "listPayoutQueue", "listPayoutSetupRequests", "markPayoutPaid", "retryPayout",
    "revealPayoutMethod", "setLinkedAccount",
  ],
} as const;

type Actor = "anonymous" | "newcomer" | "client" | "artist" | "both" | "admin" | "suspended";
const ACTORS: Actor[] = ["anonymous", "newcomer", "client", "artist", "both", "admin", "suspended"];
const SIGNED_IN: Actor[] = ["newcomer", "client", "artist", "both", "admin"];

const ALLOWED: Record<keyof typeof ACCESS, Actor[]> = {
  anyone: ["anonymous", ...SIGNED_IN],
  signedIn: SIGNED_IN,
  artistOrClient: ["client", "artist", "both", "admin"],
  artist: ["artist", "both", "admin"],
  client: ["client", "both", "admin"],
  admin: ["admin"],
};

const ROLES: Record<Exclude<Actor, "anonymous">, string[]> = {
  newcomer: [],
  client: ["client"],
  artist: ["artist"],
  both: ["artist", "client"],
  admin: [],
  suspended: ["artist", "client"],
};

const fakeAuth = createFakeAuthSession();
const headers = {} as Record<Actor, Record<string, string>>;
const previous = { admins: env.ADMIN_USER_IDS, hops: env.TRUST_PROXY_HOPS };
env.TRUST_PROXY_HOPS = 1;
env.ADMIN_USER_IDS = ["matrix_admin"];
const app = createApp({ authDependencies: fakeAuth.authDependencies });

beforeAll(async () => {
  await startTestDatabase();
  for (const actor of ACTORS) {
    if (actor === "anonymous") {
      headers[actor] = {};
      continue;
    }
    const clerkUserId = `matrix_${actor}`;
    await seedUser({ clerkUserId, roles: ROLES[actor], status: actor === "suspended" ? "suspended" : "active" });
    headers[actor] = fakeAuth.authenticate(clerkUserId);
  }
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  Object.assign(env, { ADMIN_USER_IDS: previous.admins, TRUST_PROXY_HOPS: previous.hops });
  await stopTestDatabase();
});

const cases = Object.entries(ACCESS).flatMap(([group, names]) =>
  names.map((name) => [name, group as keyof typeof ACCESS] as const));

describe("permission matrix", () => {
  it("lists every registered action exactly once", () => {
    expect(cases.map(([name]) => name).sort()).toEqual(Object.keys(actionRegistry).sort());
  });

  let caller = 0;
  it.each(cases)("%s is open to %s only", async (name, group) => {
    const action = actionRegistry[name]!;
    const handler = vi.spyOn(action, "handler").mockResolvedValue({});
    vi.spyOn(action.input, "safeParse").mockReturnValue({ success: true, data: {} } as never);

    const outcomes: Partial<Record<Actor, number>> = {};
    for (const actor of ACTORS) {
      resetRpcRateLimitsForTests();
      caller += 1;
      const response = await request(app)
        .post("/api/rpc")
        // A new address each time, so the per-address limit doesn't answer instead.
        .set("X-Forwarded-For", `10.${(caller >> 16) & 255}.${(caller >> 8) & 255}.${caller & 255}`)
        .set(headers[actor])
        .send({ action: name, input: {} });
      outcomes[actor] = response.status;
    }

    const expected = Object.fromEntries(ACTORS.map((actor) => [
      actor,
      ALLOWED[group].includes(actor) ? 200 : actor === "anonymous" ? 401 : 403,
    ]));
    expect(outcomes).toEqual(expected);
    expect(handler).toHaveBeenCalledTimes(ALLOWED[group].length);
  });
});

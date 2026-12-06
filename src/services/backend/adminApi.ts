import { DomainError } from "../../domain/errors";
import type { AdminApi } from "./adminTypes";

type Rpc = <T>(action: string, input: unknown) => Promise<T>;

export function createApiAdmin(rpc: Rpc): AdminApi {
  return {
    listPayoutQueue: (status, after) => rpc("listPayoutQueue", { status, after }),
    revealPayoutMethod: (payoutId) => rpc("revealPayoutMethod", { payoutId }),
    markPayoutPaid: (payoutId, utr) => rpc("markPayoutPaid", { payoutId, utr }),
    retryPayout: (payoutId) => rpc("retryPayout", { payoutId }),
    listPayoutSetupRequests: () => rpc("listPayoutSetupRequests", {}),
    setLinkedAccount: (input) => rpc("setLinkedAccount", input),
    listDisputes: (after) => rpc("adminListDisputes", { after }),
    getDispute: (bookingId) => rpc("adminGetDispute", { bookingId }),
    decideDispute: (input) => rpc("adminDecideDispute", input),
    listReports: (queue, after) => rpc("adminListReports", { queue, after }),
    resolveReport: (reportId) => rpc("adminResolveReport", { reportId }),
    decideReview: (reportId, hide) => rpc("adminDecideReview", { reportId, hide }),
    reviewTattooProfile: (reportId, approve) => rpc("adminReviewTattooProfile", { reportId, approve }),
    listChatFlags: (after) => rpc("adminListChatFlags", { after }),
    getChatFlag: (flagId) => rpc("adminGetChatFlag", { flagId }),
    resolveChatFlag: (flagId) => rpc("adminResolveChatFlag", { flagId }),
    listHeldArtists: (after) => rpc("adminListHeldArtists", { after }),
    setArtistHold: (artistUserId, action) => rpc("adminSetArtistHold", { artistUserId, action }),
    listSupportTickets: (status, after) => rpc("adminListSupportTickets", { status, after }),
    setSupportTicketStatus: (ticketId, status) => rpc("adminSetSupportTicketStatus", { ticketId, status }),
    getQuota: () => rpc("adminGetQuota", {}),
  };
}

/** The demo has no staff accounts. */
export function createDemoAdmin(): AdminApi {
  const refuse = async (): Promise<never> => {
    throw new DomainError("forbidden", "The staff area isn't part of the demo.");
  };
  return {
    listPayoutQueue: refuse,
    revealPayoutMethod: refuse,
    markPayoutPaid: refuse,
    retryPayout: refuse,
    listPayoutSetupRequests: refuse,
    setLinkedAccount: refuse,
    listDisputes: refuse,
    getDispute: refuse,
    decideDispute: refuse,
    listReports: refuse,
    resolveReport: refuse,
    decideReview: refuse,
    reviewTattooProfile: refuse,
    listChatFlags: refuse,
    getChatFlag: refuse,
    resolveChatFlag: refuse,
    listHeldArtists: refuse,
    setArtistHold: refuse,
    listSupportTickets: refuse,
    setSupportTicketStatus: refuse,
    getQuota: refuse,
  };
}

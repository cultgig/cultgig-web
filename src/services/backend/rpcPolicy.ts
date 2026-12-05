/** Only actions whose handlers are safe to repeat automatically belong here. */
export const IDEMPOTENT_RPC_ACTIONS = [
  "snapshot",
  "getSessionUser",
  "me",
  "getPublicArtistProfile",
  "getPublicArtist",
  "getMyArtistProfile",
  "listMyPortfolio",
  "listMyServices",
  "checkSlug",
  "listOpenGigs",
  "listMyApplications",
  "getArtistProfile",
  "getService",
  "getApplication",
  "getBooking",
  "listMyBookings",
  "getPayout",
  "listMyReviews",
  "getArtistDashboard",
  "adminListDisputes",
  "adminListReports",
  "adminListChatFlags",
  "adminListHeldArtists",
  "adminGetQuota",
  "listPayoutQueue",
  "listPayoutSetupRequests",
  "getEarningsSummary",
  "listEarnings",
  "getCommissionStatement",
  "getPayoutSettings",
  "getConversationMessages",
  "cancelMedia",
] as const;

const idempotentActions: ReadonlySet<string> = new Set(IDEMPOTENT_RPC_ACTIONS);

export function isIdempotentRpcAction(action: string): boolean {
  return idempotentActions.has(action);
}

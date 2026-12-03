/** Only actions whose handlers are safe to repeat automatically belong here. */
export const IDEMPOTENT_RPC_ACTIONS = [
  "snapshot",
  "getSessionUser",
  "me",
  "getPublicArtistProfile",
  "listOpenGigs",
  "getArtistProfile",
  "getService",
  "getApplication",
  "getBooking",
  "getPayout",
  "getConversationMessages",
] as const;

const idempotentActions: ReadonlySet<string> = new Set(IDEMPOTENT_RPC_ACTIONS);

export function isIdempotentRpcAction(action: string): boolean {
  return idempotentActions.has(action);
}

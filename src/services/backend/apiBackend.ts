import { DomainError, type DomainErrorCode } from "../../domain/errors";
import type { MarketplaceRole, OnboardingState } from "../../types/marketplace";
import type { AuthApi, Backend, MarketplaceApi, MarketplaceSnapshot, SessionProfile } from "./types";

export interface ApiBackendOptions {
  baseUrl: string;
  /** Current session token, or null when signed out. */
  getToken?: () => Promise<string | null>;
  fetch?: typeof fetch;
}

/** The shape the server's `me` and `addRole` actions return (server/src/modules/auth/actions.ts). */
interface ServerAccount {
  roles: MarketplaceRole[];
  onboarding?: Partial<Record<MarketplaceRole, { step?: number; completedAt?: string | null }>>;
}

const DOMAIN_CODES: readonly string[] = ["unauthenticated", "forbidden", "not_found", "invalid_input", "invalid_transition", "stale_proposal", "own_proposal", "already_accepted", "duplicate", "expired", "not_configured", "conflict"] satisfies DomainErrorCode[];

/** clerk-js exposes itself on window; outside React this is how to get the current session token. */
async function clerkToken(): Promise<string | null> {
  const clerk = (window as unknown as { Clerk?: { session?: { getToken(): Promise<string | null> } | null } }).Clerk;
  return (await clerk?.session?.getToken()) ?? null;
}

function toProfile(account: ServerAccount): SessionProfile {
  const state = (role: MarketplaceRole): OnboardingState => {
    const progress = account.onboarding?.[role];
    if (progress?.completedAt) return "complete";
    return progress?.step ? "draft" : "not_started";
  };
  return { roles: account.roles, onboarding: { artist: state("artist"), client: state("client") } };
}

async function notWired(): Promise<never> {
  throw new DomainError("not_configured", "This isn't available yet.");
}

/**
 * Production backend: calls the Express API's RPC endpoint with the Clerk session token. Only the
 * session actions and the snapshot are wired; everything else fails with a plain message.
 */
export function createApiBackend({ baseUrl, getToken = clerkToken, fetch: request = (...args) => window.fetch(...args) }: ApiBackendOptions): Backend {
  async function rpc<T>(action: string, input: unknown = {}, token?: string | null): Promise<T> {
    const bearer = token === undefined ? await getToken() : token;
    const response = await request(`${baseUrl}/api/rpc`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify({ action, input }),
    });
    const body = (await response.json().catch(() => null)) as { ok?: boolean; data?: T; error?: { code?: string; message?: string } } | null;
    if (response.ok && body?.ok) return body.data as T;
    const code = body?.error?.code ?? "";
    if (DOMAIN_CODES.includes(code)) throw new DomainError(code as DomainErrorCode, body?.error?.message ?? "Something went wrong.");
    throw new Error(`API request failed (${response.status}).`);
  }

  async function snapshot(): Promise<MarketplaceSnapshot> {
    const token = await getToken();
    const data = await rpc<MarketplaceSnapshot>("snapshot", {}, token);
    // A token the API doesn't accept is treated as anonymous; surface it instead of looking signed out.
    if (token && !data.viewer) throw new DomainError("unauthenticated", "We couldn't verify your session. Sign out and sign in again.");
    return data;
  }

  const auth: AuthApi = {
    provider: "clerk",
    getSessionUser: async () => (await snapshot()).viewer,
    // Clerk's components own every credential flow; these are only used by the demo backend.
    signUp: notWired,
    signIn: notWired,
    signInWithGoogle: notWired,
    completeOAuth: notWired,
    signOut: notWired,
    requestEmailVerification: notWired,
    confirmEmailVerification: notWired,
    requestPasswordReset: notWired,
    resetPassword: notWired,
  };

  const market: MarketplaceApi = {
    provider: "clerk",
    snapshot,
    subscribe: () => () => undefined,
    me: async () => toProfile(await rpc<ServerAccount>("me")),
    addRole: async (role) => void (await rpc("addRole", { role })),
    setActiveRole: async (role) => void (await rpc("setActiveRole", { role })),
    updateAccount: notWired,
    updateSettings: notWired,
    requestDeactivation: notWired,
    saveArtistOnboarding: notWired,
    saveClientOnboarding: notWired,
    updateArtistProfile: notWired,
    upsertServicePackage: notWired,
    deleteServicePackage: notWired,
    addPortfolioItem: notWired,
    updatePortfolioItem: notWired,
    removePortfolioItem: notWired,
    reorderPortfolio: notWired,
    setUnavailableDates: notWired,
    toggleSavedArtist: notWired,
    saveGig: notWired,
    setGigStatus: notWired,
    applyToGig: notWired,
    withdrawApplication: notWired,
    setApplicationStatus: notWired,
    openApplicationConversation: notWired,
    startInquiry: notWired,
    sendMessage: notWired,
    markConversationRead: notWired,
    sendProposal: notWired,
    respondToProposal: notWired,
    withdrawProposal: notWired,
    transitionBooking: notWired,
    confirmBookingWithoutPayment: notWired,
    createPaymentOrder: notWired,
    markNotificationRead: notWired,
    markAllNotificationsRead: notWired,
    submitReview: notWired,
    report: notWired,
    blockUser: notWired,
    createSupportTicket: notWired,
  };

  return { auth, market };
}

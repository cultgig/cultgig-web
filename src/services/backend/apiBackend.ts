import { DomainError } from "../../domain/errors";
import { clerkSignOut } from "../../features/auth/sessionToken";
import type {
  ArtistOnboardingInput,
  AuthApi,
  Backend,
  ClientOnboardingInput,
  MarketplaceApi,
  MarketplaceSnapshot,
  OnboardingCompletion,
  OnboardingProgress,
  SessionProfile,
} from "./types";
import type {
  ArtistProfile,
  MarketplaceRole,
  OnboardingState,
} from "../../types/marketplace";
import { createRpcClient } from "./serverClient";

export interface ApiBackendOptions {
  baseUrl: string;
  getToken?: () => Promise<string | null>;
  fetch?: typeof globalThis.fetch;
}

interface ServerAccount {
  roles: MarketplaceRole[];
  activeRole?: MarketplaceRole | null;
  onboarding?: Partial<Record<MarketplaceRole, { step?: number; completedAt?: string | null }>>;
}

function toProfile(account: ServerAccount): SessionProfile {
  const state = (role: MarketplaceRole): OnboardingState => {
    const progress = account.onboarding?.[role];
    if (progress?.completedAt) return "complete";
    return progress?.step ? "draft" : "not_started";
  };
  return {
    roles: account.roles,
    onboarding: { artist: state("artist"), client: state("client") },
  };
}

function notConfigured(method: string): () => Promise<never> {
  return async () => {
    throw new DomainError("not_configured", `${method} is managed by Clerk and isn't available through the API.`);
  };
}

function toServerProfilePatch(patch: Partial<Omit<
  ArtistProfile,
  "id" | "ownerUserId" | "slug" | "isSample" | "createdAt" | "updatedAt"
>>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const directFields = [
    "displayName",
    "tagline",
    "bio",
    "primaryCategory",
    "secondaryCategories",
    "city",
    "experienceYears",
    "languages",
    "equipmentNotes",
    "avatarUrl",
    "avatarAlt",
    "coverUrl",
    "coverAlt",
    "published",
  ] as const;
  for (const field of directFields) {
    const value = patch[field];
    if (value !== undefined) result[field] = value;
  }
  if (patch.travelCities !== undefined) result.serviceCities = patch.travelCities;
  if (patch.workingMode !== undefined) result.travel = patch.workingMode === "remote"
    ? "remote"
    : patch.workingMode === "both" ? "flexible" : "local";
  return result;
}

function toServerGigInput(input: Parameters<MarketplaceApi["saveGig"]>[0]): Record<string, unknown> {
  const { status: _status, ...draft } = input;
  return draft;
}

export function createApiBackend({ baseUrl, getToken, fetch: fetcher }: ApiBackendOptions): Backend {
  const rpc = createRpcClient({ baseUrl, getToken, fetch: fetcher });
  let latestSnapshot: MarketplaceSnapshot | null = null;
  let latestSnapshotVersion: string | null = null;

  async function snapshot(): Promise<MarketplaceSnapshot> {
    const result = await rpc<MarketplaceSnapshot & {
      unchanged?: boolean;
      snapshotVersion?: string;
    }>("snapshot", latestSnapshotVersion ? { sinceVersion: latestSnapshotVersion } : {});
    if (result.unchanged) {
      if (!latestSnapshot) {
        throw new DomainError("conflict", "The server reported unchanged data before the initial snapshot loaded.");
      }
      return latestSnapshot;
    }
    latestSnapshot = result;
    latestSnapshotVersion = result.snapshotVersion ?? null;
    return result;
  }

  const auth: AuthApi = {
    provider: "clerk",
    getSessionUser: async () => {
      const current = await snapshot();
      return current.viewer;
    },
    signUp: notConfigured("Sign-up"),
    signIn: notConfigured("Sign-in"),
    signInWithGoogle: notConfigured("Google sign-in"),
    completeOAuth: async () => {
      await rpc<ServerAccount>("me", {});
      const current = await snapshot();
      if (!current.viewer) throw new DomainError("unauthenticated", "Sign in to continue.");
      return current.viewer;
    },
    signOut: clerkSignOut,
    requestEmailVerification: notConfigured("Email verification"),
    confirmEmailVerification: notConfigured("Email verification"),
    requestPasswordReset: notConfigured("Password reset"),
    resetPassword: notConfigured("Password reset"),
  };

  const market: MarketplaceApi = {
    provider: "clerk",
    snapshot,
    me: async () => toProfile(await rpc<ServerAccount>("me", {})),
    updateAccount: async (patch) => {
      await rpc("updateAccount", patch);
    },
    setActiveRole: async (role) => {
      await rpc("setActiveRole", { role });
    },
    addRole: async (role) => {
      await rpc("addRole", { role });
    },
    updateSettings: async (patch) => {
      await rpc("updateSettings", { patch });
    },
    requestDeactivation: async () => {
      await rpc("requestDeactivation", {});
    },
    saveArtistOnboarding: async (input: ArtistOnboardingInput, complete: boolean) => {
      await rpc("saveArtistOnboarding", { input, complete });
    },
    getOnboarding: async () => rpc<OnboardingProgress>("getOnboarding", {}),
    saveOnboardingStep: async (step: number, data: Record<string, unknown>) => (
      rpc<OnboardingProgress>("saveOnboardingStep", { step, data })
    ),
    completeOnboarding: async () => rpc<OnboardingCompletion>("completeOnboarding", {}),
    saveClientOnboarding: async (input: ClientOnboardingInput, complete: boolean) => {
      await rpc("saveClientOnboarding", { input, complete });
    },
    publishProfile: async () => rpc("publishProfile", {}),
    updateArtistProfile: async (patch) => {
      await rpc("updateArtistProfile", toServerProfilePatch(patch));
    },
    upsertServicePackage: async (pkg) => {
      const input: Record<string, unknown> = { ...pkg };
      if (!/^[a-f\d]{24}$/i.test(pkg.id)) delete input.id;
      await rpc("upsertServicePackage", input);
    },
    deleteServicePackage: async (packageId) => {
      await rpc("deleteServicePackage", { packageId });
    },
    addPortfolioItem: async (item) => {
      await rpc("addPortfolioItem", item);
    },
    updatePortfolioItem: async (itemId, patch) => {
      await rpc("updatePortfolioItem", { itemId, patch });
    },
    removePortfolioItem: async (itemId) => {
      await rpc("removePortfolioItem", { itemId });
    },
    reorderPortfolio: async (itemIds) => {
      await rpc("reorderPortfolio", { itemIds });
    },
    setUnavailableDates: async (dates) => {
      await rpc("setUnavailableDates", { dates });
    },
    toggleSavedArtist: async (artistProfileId) => rpc("toggleSavedArtist", { artistProfileId }),
    saveGig: async (input, options) => rpc("saveGig", {
      input: toServerGigInput(input),
      options,
    }),
    setGigStatus: async (gigId, status) => {
      await rpc("setGigStatus", { gigId, status });
    },
    applyToGig: async (input) => rpc("applyToGig", input),
    withdrawApplication: async (applicationId) => {
      await rpc("withdrawApplication", { applicationId });
    },
    setApplicationStatus: async (applicationId, status) => {
      await rpc("setApplicationStatus", { applicationId, status });
    },
    openApplicationConversation: async (applicationId) => rpc("openApplicationConversation", { applicationId }),
    startInquiry: async (params) => rpc("startInquiry", params),
    sendMessage: async (conversationId, body) => {
      await rpc("sendMessage", { conversationId, body });
    },
    markConversationRead: async (conversationId) => {
      await rpc("markConversationRead", { conversationId });
    },
    sendProposal: async (conversationId, draft) => {
      await rpc("sendProposal", { conversationId, draft });
    },
    respondToProposal: async (conversationId, proposalId, expectedVersion, response) => rpc(
      "respondToProposal",
      { conversationId, proposalId, expectedVersion, response },
    ),
    withdrawProposal: async (conversationId, proposalId) => {
      await rpc("withdrawProposal", { conversationId, proposalId });
    },
    transitionBooking: async (bookingId, to, reason) => {
      await rpc("transitionBooking", { bookingId, to, reason });
    },
    confirmBookingWithoutPayment: notConfigured("Demo-only booking confirmation"),
    createPaymentOrder: async (bookingId) => rpc("createPaymentOrder", { bookingId }),
    markNotificationRead: async (notificationId) => {
      await rpc("markNotificationRead", { notificationId });
    },
    markAllNotificationsRead: async () => {
      await rpc("markAllNotificationsRead", {});
    },
    submitReview: async (bookingId, ratings, text) => {
      await rpc("submitReview", { bookingId, ratings, text });
    },
    report: async (params) => {
      await rpc("report", params);
    },
    blockUser: async (userId) => {
      await rpc("blockUser", { userId });
    },
    createSupportTicket: async (ticket) => rpc("createSupportTicket", ticket),
    subscribe: () => () => undefined,
  };

  return { auth, market };
}

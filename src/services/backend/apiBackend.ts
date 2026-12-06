import { DomainError } from "../../domain/errors";
import type { ApplicationDeclineReason } from "../../domain/gigs";
import { MAINTENANCE_MESSAGE, UPLOADS_PAUSED_MESSAGE } from "../../domain/freeLimits";
import { serviceStatus } from "../../lib/serviceStatus";
import { currentLegalConsent } from "../../domain/legalVersions";
import {
  mediaUrl,
  cloudinaryVideoPosterUrl,
} from "../../domain/mediaUrl";
import {
  type MediaKind,
  type MediaPurpose,
} from "../../domain/mediaLimits";
import { getClerkSessionToken, clerkSignOut } from "../../features/auth/sessionToken";
import { compressImage, readMediaDuration, validateDuration, validateMediaFile } from "../media";
import type {
  ApplicationPage,
  ArtistOnboardingInput,
  ArtistAvailability,
  ArtistAvailabilityRules,
  ArtistGig,
  ArtistInquiry,
  ArtistProfilePatch,
  AuthApi,
  Backend,
  BookingDetails,
  BookingPage,
  ChatConversationListItem,
  ChatMessagePage,
  ClientGigDetail,
  ClientGigPage,
  ClientOnboardingInput,
  ClientOnboardingProgress,
  MarketplaceApi,
  MarketplaceSnapshot,
  GigApplicantPage,
  GigApplicantSort,
  OnboardingCompletion,
  OnboardingProgress,
  OpenGigFilters,
  OpenGigPage,
  InquiryResponseInput,
  InquiryResponseResult,
  PublicArtistResult,
  PublicAvailability,
  SessionProfile,
  SlugAvailability,
  UploadedMedia,
} from "./types";
import type { ApplicationStatus, ChatMessage, MarketplaceRole, OnboardingState, UserSettings } from "../../types/marketplace";
import { createApiAdmin } from "./adminApi";
import { createRpcClient, postApi } from "./serverClient";

export interface ApiBackendOptions {
  baseUrl: string;
  getToken?: () => Promise<string | null>;
  fetch?: typeof globalThis.fetch;
}

interface UploadSignResponse {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  params: Record<string, string | number | boolean>;
  uploadUrl: string;
}

interface MediaSignResponse {
  ok?: boolean;
  data?: UploadSignResponse;
  code?: string;
  message?: string;
}

interface CloudinaryUploadResponse {
  public_id?: string;
  bytes?: number;
  error?: { message?: string };
}

function uploadToCloudinary(
  uploadUrl: string,
  upload: Blob,
  filename: string,
  sign: UploadSignResponse,
  onProgress?: (progress: number) => void,
  signal?: AbortSignal,
): Promise<CloudinaryUploadResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    for (const [key, value] of Object.entries(sign.params)) form.append(key, String(value));
    form.append("api_key", sign.apiKey);
    form.append("signature", sign.signature);
    form.append("file", upload, filename);
    xhr.open("POST", uploadUrl);
    xhr.timeout = 120_000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onerror = () => reject(new DomainError("not_configured", "We couldn't reach the media upload service."));
    xhr.ontimeout = () => reject(new DomainError("not_configured", "The media upload took too long. Please try again."));
    xhr.onabort = () => reject(new DOMException("Upload cancelled.", "AbortError"));
    xhr.onload = () => {
      let body: CloudinaryUploadResponse | null = null;
      try {
        body = JSON.parse(xhr.responseText) as CloudinaryUploadResponse;
      } catch {
        body = null;
      }
      if (xhr.status < 200 || xhr.status >= 300 || !body?.public_id || typeof body.bytes !== "number") {
        const providerMessage = body?.error?.message ?? "";
        // VERIFY: Cloudinary doesn't document the reply for an exhausted quota, so match broadly.
        if (xhr.status === 420 || xhr.status === 429 || xhr.status >= 500 || /quota|credits|bandwidth|limit exceeded/i.test(providerMessage)) {
          console.warn("Cloudinary uploads unavailable.");
          serviceStatus.pauseUploads();
          reject(new DomainError("unavailable", UPLOADS_PAUSED_MESSAGE));
          return;
        }
        reject(new DomainError("invalid_input", "We couldn't upload that file. Check its format and size, then try again."));
        return;
      }
      resolve(body);
    };
    if (signal?.aborted) {
      reject(new DOMException("Upload cancelled.", "AbortError"));
      return;
    }
    const abort = () => xhr.abort();
    signal?.addEventListener("abort", abort, { once: true });
    xhr.onloadend = () => signal?.removeEventListener("abort", abort);
    xhr.send(form);
  });
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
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

function toServerProfilePatch(patch: ArtistProfilePatch): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const directFields = [
    "slug",
    "displayName",
    "tagline",
    "bio",
    "primaryCategory",
    "secondaryCategories",
    "city",
    "state",
    "socials",
    "travelRadiusKm",
    "artistFormat",
    "experienceYears",
    "languages",
    "equipmentNotes",
    "avatarUrl",
    "coverUrl",
    "tattooHygieneConfirmed",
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

export function createApiBackend({ baseUrl, getToken, fetch: fetcher }: ApiBackendOptions): Backend {
  const rpc = createRpcClient({ baseUrl, getToken, fetch: fetcher });
  const fetcherImpl = fetcher ?? globalThis.fetch.bind(globalThis);
  const tokenProvider = getToken ?? getClerkSessionToken;
  let latestSnapshot: MarketplaceSnapshot | null = null;
  let latestSnapshotVersion: string | null = null;

  /** Null on any failure, so the caller's RPC request (with its retry and messages) takes over. */
  async function cachedPublicArtist(slug: string): Promise<PublicArtistResult | null> {
    try {
      const response = await fetcherImpl(`${baseUrl.replace(/\/+$/, "")}/public/artists/${encodeURIComponent(slug)}`, {
        signal: AbortSignal.timeout(20_000),
      });
      const body = response.ok ? await response.json() as { ok?: boolean; data?: PublicArtistResult } : null;
      return body?.ok && body.data ? body.data : null;
    } catch {
      return null;
    }
  }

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
    updateAccount: async ({ displayName, ...rest }) => {
      await rpc("updateAccount", { ...rest, ...(displayName !== undefined ? { name: displayName } : {}) });
    },
    setContactPhone: async (phone) => {
      await rpc("setContactPhone", { phone });
    },
    exportMyData: async () => rpc("exportMyData", {}),
    deleteAccount: async () => {
      await rpc("deleteAccount", {});
    },
    acceptTerms: async () => {
      await rpc("acceptTerms", currentLegalConsent(true));
    },
    getArtistDashboard: async () => rpc("getArtistDashboard", {}),
    getClientDashboard: async () => rpc("getClientDashboard", {}),
    setActiveRole: async (role) => {
      await rpc("setActiveRole", { role });
    },
    addRole: async (role) => {
      await rpc("addRole", { role });
    },
    updateSettings: async (patch) => {
      return rpc<UserSettings>("updateSettings", { patch });
    },
    updateNotificationPrefs: async (patch) => {
      await rpc("updateNotificationPrefs", { patch });
    },
    requestDeactivation: async () => rpc<{ deactivated: true }>("requestDeactivation", {}),
    saveArtistOnboarding: async (input: ArtistOnboardingInput, complete: boolean) => {
      await rpc("saveArtistOnboarding", { input, complete });
    },
    getOnboarding: async () => rpc<OnboardingProgress>("getOnboarding", {}),
    saveOnboardingStep: async (step: number, data: Record<string, unknown>) => (
      rpc<OnboardingProgress>("saveOnboardingStep", { step, data })
    ),
    completeOnboarding: async () => rpc<OnboardingCompletion>("completeOnboarding", {}),
    getClientOnboarding: async () => rpc<ClientOnboardingProgress>("getClientOnboarding", {}),
    saveClientOnboarding: async (input: ClientOnboardingInput, complete: boolean) => (
      rpc<ClientOnboardingProgress>("saveClientOnboarding", { input, complete })
    ),
    publishProfile: async () => rpc("publishProfile", {}),
    unpublishProfile: async () => rpc("unpublishProfile", {}),
    getMyArtistProfile: async () => rpc("getMyArtistProfile", {}),
    saveArtistProfile: async (patch) => rpc("saveArtistProfile", toServerProfilePatch(patch)),
    checkSlug: async (slug) => rpc<SlugAvailability>("checkSlug", { slug }),
    searchArtists: async (input) => rpc("searchArtists", input),
    getSearchFacets: async (filters) => rpc("getSearchFacets", filters ?? {}),
    getPublicArtistProfile: (async (slug: string, more?: object) => rpc("getPublicArtistProfile", { slug, ...more })) as MarketplaceApi["getPublicArtistProfile"],
    getPublicArtist: async (slug, cursor) => {
      // Signed-out visitors take the cacheable address; the RPC action covers everything else.
      if (!cursor && !await tokenProvider()) {
        const cached = await cachedPublicArtist(slug);
        if (cached) return cached;
      }
      return rpc<PublicArtistResult>("getPublicArtist", { slug, ...(cursor ? { cursor } : {}) });
    },
    updateArtistProfile: async (patch) => {
      const editable = { ...patch };
      delete editable.slug;
      delete editable.tattooHygieneConfirmed;
      await rpc("updateArtistProfile", toServerProfilePatch(editable));
    },
    listMyServices: async () => rpc("listMyServices", {}),
    createService: async (input) => rpc("createService", input),
    updateService: async (serviceId, patch) => rpc("updateService", { serviceId, patch }),
    toggleService: async (serviceId, isActive) => rpc("toggleService", { serviceId, isActive }),
    deleteService: async (serviceId) => rpc("deleteService", { serviceId }),
    listMyPortfolio: async () => rpc("listMyPortfolio", {}),
    addPortfolioItem: async (item) => {
      return rpc("addPortfolioItem", item);
    },
    updatePortfolioItem: async (itemId, patch) => {
      await rpc("updatePortfolioItem", { itemId, patch });
    },
    removePortfolioItem: async (itemId) => {
      await rpc("removePortfolioItem", { itemId });
    },
    reorderPortfolio: async (orderedIds) => {
      await rpc("reorderPortfolio", { orderedIds });
    },
    setCoverItem: async (itemId) => {
      await rpc("setCoverItem", { itemId });
    },
    setUnavailableDates: async (dates) => {
      await rpc("setUnavailableDates", { dates });
    },
    getMyAvailability: async (from, to) => rpc<ArtistAvailability>("getMyAvailability", { from, to }),
    saveAvailabilityRules: async (rules: ArtistAvailabilityRules) => {
      await rpc("saveAvailabilityRules", rules);
    },
    blockDates: async (dates, reason) => {
      await rpc("blockDates", { dates, ...(reason ? { reason } : {}) });
    },
    unblockDates: async (dates) => {
      await rpc("unblockDates", { dates });
    },
    getPublicAvailability: async (slug, from, to) => (
      rpc<PublicAvailability>("getPublicAvailability", { slug, from, to })
    ),
    getPublicAvailabilityMany: async (slugs, from, to) => {
      const { results } = await rpc<{ results: { slug: string; dates: PublicAvailability["dates"] }[] }>("getPublicAvailabilityMany", { slugs, from, to });
      return Object.fromEntries(results.map((result) => [result.slug, { dates: result.dates }]));
    },
    toggleSavedArtist: async (artistProfileId, saved) => (
      await rpc<{ saved: boolean }>("toggleSavedArtist", { artistProfileId, ...(saved === undefined ? {} : { saved }) })
    ).saved,
    listSavedArtists: async (cursor) => rpc("listSavedArtists", cursor ? { cursor } : {}),
    saveGig: async (input, options) => {
      const duration = Number.parseFloat(input.durationSummary);
      const patch = {
        title: input.title,
        description: input.description,
        category: input.category,
        city: input.city,
        venueType: input.venueType ?? "indoor",
        eventDate: input.eventDate,
        startTime: input.startTime,
        ...(Number.isFinite(duration) ? { durationHours: Math.max(1, Math.min(24, Math.round(duration))) } : {}),
        ...(input.budgetMinInr == null ? {} : { budgetMinPaise: Math.round(input.budgetMinInr * 100) }),
        ...(input.budgetMaxInr == null ? {} : { budgetMaxPaise: Math.round(input.budgetMaxInr * 100) }),
        headcount: input.headcount ?? input.artistsNeeded,
      };
      const saved = await rpc<{ id: string }>("saveGig", {
        ...(options.gigId ? { gigId: options.gigId } : {}),
        patch,
      });
      if (options.publish) await rpc("publishGig", { gigId: saved.id });
      const viewer = latestSnapshot?.viewer;
      const timestamp = new Date().toISOString();
      return {
        ...input,
        id: saved.id,
        isSample: false,
        clientId: viewer?.id ?? "",
        clientDisplayName: viewer?.displayName ?? "Client",
        clientType: latestSnapshot?.myClientProfile?.accountType ?? "individual",
        createdAt: timestamp,
        updatedAt: timestamp,
      };
    },
    saveGigDraft: async (patch, gigId) => rpc("saveGig", {
      ...(gigId ? { gigId } : {}),
      patch,
    }),
    publishGig: async (gigId) => rpc("publishGig", { gigId }),
    setGigStatus: async (gigId, status) => {
      await rpc("setGigStatus", { gigId, status });
    },
    listMyGigs: async (filters = {}) => rpc<ClientGigPage>("listMyGigs", filters),
    getMyGig: async (gigId) => rpc<ClientGigDetail>("getMyGig", { gigId }),
    listGigApplicants: async (filters: { gigId: string; status?: ApplicationStatus; sort?: GigApplicantSort; cursor?: string }) =>
      rpc<GigApplicantPage>("listGigApplicants", filters),
    listOpenGigs: async (filters: OpenGigFilters = {}) => rpc<OpenGigPage>("listOpenGigs", filters),
    getGig: async (gigId) => rpc<ArtistGig>("getGig", { gigId }),
    saveOpenGig: async (gigId) => rpc("saveOpenGig", { gigId }),
    unsaveGig: async (gigId) => rpc("unsaveGig", { gigId }),
    listSavedGigs: async () => rpc<ArtistGig[]>("listSavedGigs", {}),
    applyToGig: async (input) => rpc("applyToGig", input),
    listMyApplications: async (filters = {}) => rpc<ApplicationPage>("listMyApplications", filters),
    withdrawApplication: async (applicationId) => {
      await rpc("withdrawApplication", { applicationId });
    },
    setApplicationStatus: async (applicationId, status, reason?: ApplicationDeclineReason) => {
      await rpc("setApplicationStatus", { applicationId, status, ...(reason ? { reason } : {}) });
    },
    openApplicationConversation: async (applicationId) => rpc("openApplicationConversation", { applicationId }),
    listConversations: async () => rpc<ChatConversationListItem[]>("listConversations", {}),
    getMessages: async (conversationId, afterCursor, limit) => rpc<ChatMessagePage>("getMessages", {
      conversationId,
      ...(afterCursor ? { afterCursor } : {}),
      ...(limit ? { limit } : {}),
    }),
    listMyInquiries: (async (as?: "client") => rpc("listMyInquiries", as ? { as } : { as: "artist" })) as MarketplaceApi["listMyInquiries"],
    respondToInquiry: async (input: InquiryResponseInput) => rpc<InquiryResponseResult>("respondToInquiry", input),
    createInquiry: async (params) => rpc("createInquiry", params),
    sendMessage: async (conversationId, body, attachments = []) => rpc<ChatMessage>("sendMessage", {
      conversationId,
      body,
      attachmentIds: attachments.map((attachment) => attachment.publicId),
    }),
    markConversationRead: async (conversationId) => {
      await rpc("markConversationRead", { conversationId });
    },
    blockConversation: async (conversationId) => {
      await rpc("blockConversation", { conversationId });
    },
    sendProposal: async (conversationId, draft) => {
      await rpc("sendOffer", {
        conversationId,
        amountPaise: draft.amountPaise,
        message: draft.message ?? draft.deliverables,
        validityHours: draft.validityHours ?? 72,
      });
    },
    respondToProposal: async (_conversationId, proposalId, expectedVersion, response, reason) => {
      if (response === "accept") {
        return rpc<string>("acceptOffer", { offerId: proposalId, version: expectedVersion });
      }
      await rpc("declineOffer", { offerId: proposalId, version: expectedVersion, ...(reason?.trim() ? { reason: reason.trim() } : {}) });
      return null;
    },
    withdrawProposal: async (_conversationId, proposalId) => {
      await rpc("withdrawOffer", { offerId: proposalId });
    },
    listMyBookings: async (filters = {}) => rpc<BookingPage>("listMyBookings", filters),
    getBooking: async (id) => rpc<BookingDetails>("getBooking", { id }),
    markEventStarted: async (id) => {
      await rpc("markEventStarted", { id });
    },
    markEventCompleted: async (id) => {
      await rpc("markEventCompleted", { id });
    },
    reportProblem: async (id, reason) => rpc<{ disputed: boolean }>("reportProblem", { id, reason }),
    transitionBooking: async (bookingId, to, reason) => {
      await rpc("transitionBooking", { bookingId, to, reason });
    },
    confirmCompletion: async (bookingId) => {
      await rpc("confirmCompletion", { bookingId });
    },
    confirmBookingWithoutPayment: notConfigured("Demo-only booking confirmation"),
    createPaymentOrder: async (bookingId) => rpc("createPaymentOrder", { bookingId }),
    verifyPayment: async (response) => postApi("/payments/verify", response),
    cancelBooking: async (bookingId, reason) => rpc("cancelBooking", { bookingId, reason }),
    previewCancellation: async (bookingId) => rpc("previewCancellation", { bookingId }),
    openDispute: async (input) => rpc("openDispute", input),
    respondToDispute: async (input) => rpc("respondToDispute", input),
    getEarningsSummary: async () => rpc("getEarningsSummary", {}),
    listEarnings: async (filters = {}) => rpc("listEarnings", filters),
    getFirstBookingGuide: async () => rpc("getFirstBookingGuide", {}),
    dismissFirstBookingGuide: async () => rpc("dismissFirstBookingGuide", {}),
    getPaymentReceipt: async (bookingId) => rpc("getPaymentReceipt", { bookingId }),
    getCommissionStatement: async (bookingId) => rpc("getCommissionStatement", { bookingId }),
    getPayoutSettings: async () => rpc("getPayoutSettings", {}),
    savePayoutMethod: async (method) => rpc("savePayoutMethod", { method }),
    startPayoutSetup: async () => rpc("startPayoutSetup", {}),
    listNotifications: async () => rpc("listNotifications", {}),
    markNotificationRead: async (notificationId) => {
      await rpc("markNotificationRead", { notificationId });
    },
    markAllRead: async () => {
      await rpc("markAllRead", {});
    },
    markAllNotificationsRead: async () => {
      await rpc("markAllRead", {});
    },
    getEmailQuota: async () => rpc("getEmailQuota", {}),
    submitReview: async (bookingId, rating, text) => rpc("submitReview", { bookingId, rating, text }),
    listMyReviews: async (cursor) => rpc("listMyReviews", { cursor }),
    listMyClientReviews: async (cursor) => rpc("listMyClientReviews", { cursor }),
    replyToReview: async (reviewId, text) => rpc("replyToReview", { reviewId, text }),
    reportReview: async (reviewId, reason) => {
      await rpc("reportReview", { reviewId, reason });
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

  const media: Backend["media"] = {
    async upload(file: File, purpose: MediaPurpose, onProgress, options) {
      const originalKind = validateMediaFile(file, purpose);
      let uploadBlob: Blob = file;
      let uploadMime = file.type;
      let durationSec: number | undefined;

      if (originalKind === "image") {
        uploadBlob = await compressImage(file, purpose);
        uploadMime = "image/jpeg";
      } else {
        durationSec = await readMediaDuration(file, originalKind);
        validateDuration(durationSec, purpose, originalKind);
      }
      if (options?.signal?.aborted) throw new DOMException("Upload cancelled.", "AbortError");

      const token = await tokenProvider();
      if (!token) throw new DomainError("unauthenticated", "Sign in before uploading media.");
      const controller = new AbortController();
      const abortSign = () => controller.abort();
      const signTimeout = setTimeout(() => controller.abort(), 65_000);
      options?.signal?.addEventListener("abort", abortSign, { once: true });
      let signResponse: Response;
      try {
        signResponse = await fetcherImpl(`${baseUrl.replace(/\/+$/, "")}/api/media/sign`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            purpose,
            bytes: uploadBlob.size,
            mime: uploadMime,
            ...(options?.contextId ? { contextId: options.contextId } : {}),
          }),
          signal: controller.signal,
        });
      } catch (error) {
        if (options?.signal?.aborted) throw new DOMException("Upload cancelled.", "AbortError");
        if (controller.signal.aborted) {
          throw new DomainError("not_configured", "The server is taking longer than expected. Please try again.");
        }
        if (isAbortError(error)) throw new DOMException("Upload cancelled.", "AbortError");
        throw new DomainError("not_configured", "We couldn't prepare a secure media upload.");
      } finally {
        clearTimeout(signTimeout);
        options?.signal?.removeEventListener("abort", abortSign);
      }

      let signBody: MediaSignResponse | null = null;
      try {
        signBody = await signResponse.json() as MediaSignResponse;
      } catch {
        signBody = null;
      }
      if (!signResponse.ok || signBody?.ok !== true || !signBody.data) {
        const code = signBody?.code;
        const message = signBody?.message;
        if (code === "rate_limited") throw new DomainError("rate_limited", message ?? "Too many uploads. Try again shortly.");
        if (code === "forbidden") throw new DomainError("forbidden", message ?? "You don't have permission to upload this file.");
        if (code === "invalid_input") throw new DomainError("invalid_input", message ?? "This file isn't allowed.");
        if (code === "not_found") throw new DomainError("not_found", message ?? "The upload context could not be found.");
        if (code === "unauthenticated") throw new DomainError("unauthenticated", message ?? "Sign in before uploading media.");
        if (code === "maintenance") {
          serviceStatus.setMaintenance(true);
          throw new DomainError("maintenance", message ?? MAINTENANCE_MESSAGE);
        }
        if (code === "unavailable") {
          serviceStatus.pauseUploads();
          throw new DomainError("unavailable", message ?? UPLOADS_PAUSED_MESSAGE);
        }
        throw new DomainError("not_configured", "We couldn't prepare a secure media upload.");
      }

      const uploadName = originalKind === "image"
        ? file.name.replace(/\.[^.]+$/, ".jpg")
        : file.name;
      const signedPublicId = signBody.data.params.public_id;
      if (typeof signedPublicId !== "string") {
        throw new DomainError("internal_error", "The media service returned an invalid upload reservation.");
      }
      let uploaded: CloudinaryUploadResponse;
      try {
        uploaded = await uploadToCloudinary(
          signBody.data.uploadUrl,
          uploadBlob,
          uploadName,
          signBody.data,
          onProgress,
          options?.signal,
        );
        if (uploaded.public_id !== signedPublicId) {
          throw new DomainError("invalid_input", "The media service returned an unexpected upload ID.");
        }
      } catch (error) {
        await rpc("cancelMedia", { publicId: signedPublicId });
        throw error;
      }
      const confirmed = await rpc<{
        publicId: string;
        url: string;
        format?: string;
        bytes: number;
        durationSec?: number;
      }>("confirmMedia", { publicId: uploaded.public_id });
      const kind: MediaKind = originalKind;
      const url = mediaUrl(
        confirmed.publicId,
        { kind, ...(kind === "image" ? { w: 1080 as const } : { format: confirmed.format }) },
        signBody.data.cloudName,
      );
      const actualDuration = confirmed.durationSec ?? durationSec;
      return {
        publicId: confirmed.publicId,
        url,
        ...(kind === "video" ? { posterUrl: cloudinaryVideoPosterUrl(confirmed.publicId, signBody.data.cloudName) } : {}),
        ...(actualDuration === undefined ? {} : { durationSec: actualDuration }),
        bytes: confirmed.bytes,
      };
    },
  };

  return { admin: createApiAdmin(rpc), auth, market, media };
}

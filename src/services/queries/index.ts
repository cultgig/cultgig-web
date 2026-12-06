import { useInfiniteQuery, useQuery, type InfiniteData } from "@tanstack/react-query";
import type { ClientInquiry } from "@/domain/inquiries";
import type { BookingListItem } from "@/services/backend/types";
import type { SavedArtistsPage } from "@/domain/publicProfile";
import type { SearchArtistsInput, SearchArtistsResult } from "@/domain/artistSearch";
import { useMarketplace } from "@/state/MarketplaceContext";
import type {
  BookingDetails,
  ChatConversationListItem,
  ChatMessagePage,
  ClientDashboard,
  ClientOnboardingProgress,
  MarketplaceSnapshot,
  PublicArtistResult,
} from "@/services/backend/types";
import type { GigApplication, EventGig } from "@/types/marketplace";
import { queryKeys } from "./keys";

export { queryKeys } from "./keys";

interface SnapshotQueryOptions {
  enabled?: boolean;
  refetchInterval?: number | false;
  staleTime?: number;
}

function useSnapshotQuery<T>(
  select: (snapshot: MarketplaceSnapshot) => T,
  options: SnapshotQueryOptions = {},
) {
  const { backend, viewer } = useMarketplace();
  return useQuery({
    queryKey: queryKeys.snapshot(viewer?.id ?? null),
    queryFn: () => backend.market.snapshot(),
    select,
    enabled: Boolean(viewer) && (options.enabled ?? true),
    ...(options.refetchInterval !== undefined ? { refetchInterval: options.refetchInterval } : {}),
    ...(options.staleTime !== undefined ? { staleTime: options.staleTime } : {}),
    refetchIntervalInBackground: false,
  });
}

/** Server-owned client onboarding progress. Also the source of the prefills used after onboarding. */
export function useClientOnboarding(options: { enabled?: boolean } = {}) {
  const { backend, viewer } = useMarketplace();
  return useQuery<ClientOnboardingProgress>({
    queryKey: queryKeys.clientOnboarding(viewer?.id ?? null),
    queryFn: () => backend.market.getClientOnboarding(),
    enabled: Boolean(viewer) && (options.enabled ?? true),
    staleTime: 5 * 60_000,
  });
}

export function useSearchArtists(input: SearchArtistsInput) {
  const { backend } = useMarketplace();
  return useInfiniteQuery<SearchArtistsResult, Error, InfiniteData<SearchArtistsResult, string | undefined>, ReturnType<typeof queryKeys.searchArtists>, string | undefined>({
    queryKey: queryKeys.searchArtists(input),
    initialPageParam: input.cursor,
    queryFn: ({ pageParam }) => backend.market.searchArtists({ ...input, cursor: pageParam }),
    getNextPageParam: (page: SearchArtistsResult) => page.nextCursor ?? undefined,
    staleTime: 60_000,
  });
}

export function useArtist(slug: string) {
  const { backend } = useMarketplace();
  return useQuery<PublicArtistResult>({
    queryKey: queryKeys.artist(slug),
    queryFn: () => backend.market.getPublicArtist(slug),
    enabled: Boolean(slug),
    staleTime: 5 * 60_000,
  });
}

export function useClientDashboard() {
  const { backend, viewer } = useMarketplace();
  return useQuery<ClientDashboard>({
    queryKey: queryKeys.clientDashboard(viewer?.id ?? null),
    queryFn: () => backend.market.getClientDashboard(),
    enabled: Boolean(viewer),
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
}

export function useMyGigs() {
  const { viewer } = useMarketplace();
  return useSnapshotQuery(
    (snapshot): EventGig[] => snapshot.gigs.filter((gig) => gig.clientId === viewer?.id),
  );
}

export function useGigApplicants(gigId: string) {
  return useSnapshotQuery(
    (snapshot): GigApplication[] => snapshot.applications.filter((application) => application.gigId === gigId),
    { enabled: Boolean(gigId) },
  );
}

export function useBooking(bookingId: string) {
  const { backend, viewer } = useMarketplace();
  return useQuery<BookingDetails>({
    queryKey: queryKeys.booking(viewer?.id ?? null, bookingId),
    queryFn: () => backend.market.getBooking(bookingId),
    enabled: Boolean(viewer && bookingId),
  });
}

export function useConversations(options: SnapshotQueryOptions = {}) {
  return useSnapshotQuery((snapshot) => snapshot.conversations, options);
}

export function useConversationList() {
  const { backend, viewer } = useMarketplace();
  return useQuery<ChatConversationListItem[]>({
    queryKey: queryKeys.conversationList(viewer?.id ?? null),
    queryFn: () => backend.market.listConversations(),
    enabled: Boolean(viewer),
    staleTime: 0,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

export function useMessages(
  conversationId: string,
  afterCursor?: string,
  limit = 50,
  options: Pick<SnapshotQueryOptions, "enabled" | "refetchInterval"> = {},
) {
  const { backend, viewer } = useMarketplace();
  return useQuery<ChatMessagePage>({
    queryKey: queryKeys.messages(viewer?.id ?? null, conversationId, afterCursor, limit),
    queryFn: () => backend.market.getMessages(conversationId, afterCursor, limit),
    enabled: Boolean(viewer && conversationId) && (options.enabled ?? true),
    refetchInterval: options.refetchInterval,
    refetchIntervalInBackground: false,
    staleTime: 0,
  });
}

export function useNotifications(options: SnapshotQueryOptions = {}) {
  const { backend, viewer } = useMarketplace();
  return useQuery({
    queryKey: queryKeys.notifications(viewer?.id ?? null),
    queryFn: () => backend.market.listNotifications(),
    enabled: Boolean(viewer) && (options.enabled ?? true),
    ...(options.refetchInterval !== undefined ? { refetchInterval: options.refetchInterval } : {}),
    refetchIntervalInBackground: false,
    staleTime: 30_000,
  });
}

/** The client's shortlist, newest first. Always refetched on arrival so a save made elsewhere shows up. */
export function useSavedArtists() {
  const { backend, viewer } = useMarketplace();
  return useInfiniteQuery<SavedArtistsPage, Error, InfiniteData<SavedArtistsPage, string | undefined>, ReturnType<typeof queryKeys.savedArtists>, string | undefined>({
    queryKey: queryKeys.savedArtists(viewer?.id ?? null),
    initialPageParam: undefined,
    queryFn: ({ pageParam }) => backend.market.listSavedArtists(pageParam),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    enabled: Boolean(viewer),
    staleTime: 0,
  });
}

/** What the client's inbox needs beyond the snapshot: their inquiries and the payment deadlines. */
export function useClientInboxExtras() {
  const { backend, viewer } = useMarketplace();
  return useQuery<{ inquiries: ClientInquiry[]; bookings: BookingListItem[] }>({
    queryKey: queryKeys.clientInbox(viewer?.id ?? null),
    queryFn: async () => {
      const [inquiries, bookings] = await Promise.all([
        backend.market.listMyInquiries("client"),
        backend.market.listMyBookings({ role: "client" }),
      ]);
      return { inquiries, bookings: bookings.items };
    },
    enabled: Boolean(viewer),
    staleTime: 0,
  });
}

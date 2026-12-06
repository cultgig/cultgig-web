import type { SearchArtistsInput } from "@/domain/artistSearch";

export const queryKeys = {
  searchArtists: (input: SearchArtistsInput) => ["marketplace", "search-artists", input] as const,
  artistProfile: (slug: string) => ["marketplace", "artist-profile", slug] as const,
  savedArtists: (userId: string | null) => ["marketplace", "saved-artists", userId] as const,
  clientInbox: (userId: string | null) => ["marketplace", "client-inbox", userId] as const,
  artist: (slug: string) => ["marketplace", "artist", slug] as const,
  snapshot: (userId: string | null) => ["marketplace", "snapshot", userId] as const,
  clientDashboard: (userId: string | null) => ["marketplace", "client-dashboard", userId] as const,
  booking: (userId: string | null, bookingId: string) => ["marketplace", "booking", userId, bookingId] as const,
  messages: (userId: string | null, conversationId: string, afterCursor?: string, limit?: number) =>
    ["marketplace", "messages", userId, conversationId, afterCursor, limit] as const,
  conversationList: (userId: string | null) => ["marketplace", "conversation-list", userId] as const,
  clientOnboarding: (userId: string | null) => ["marketplace", "client-onboarding", userId] as const,
  notifications: (userId: string | null) => ["marketplace", "notifications", userId] as const,
};

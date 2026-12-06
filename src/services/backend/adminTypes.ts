import type { QuotaWarning } from "../../domain/freeLimits";
import type { DisputeDecision } from "../../domain/disputes";
import type { LinkedAccountStatus, PayoutMethodInput } from "../../domain/payouts";

/** The staff area. Every call is refused by the server unless the caller is in ADMIN_USER_IDS. */

export interface AdminPage<T> {
  items: T[];
  nextCursor: string | null;
}

export interface AdminPayout {
  payoutId: string;
  bookingId: string;
  artistUserId: string;
  artistName: string;
  amountPaise: number;
  masked: string;
}

export interface AdminSetupRequest {
  artistUserId: string;
  name: string;
  email: string;
  status: string;
}

export interface AdminDisputeRow {
  bookingId: string;
  eventDate: string;
  artistName: string;
  clientName: string;
  agreedPaise: number;
  reason: string;
}

export interface AdminChatLine {
  sender: string;
  at: string;
  /** What the other person saw. */
  body: string;
  /** What was typed, when it was masked. Kept for 90 days. */
  original: string | null;
}

export interface AdminDispute extends AdminDisputeRow {
  status: string;
  city: string;
  money: { paidPaise: number; refundablePaise: number; artistPayoutPaise: number; payoutStatus: string };
  statements: { role: "artist" | "client"; name: string; details: string; at: string; evidence: string[] }[];
  reports: { name: string; details: string; at: string }[];
  chat: AdminChatLine[];
}

export interface AdminReport {
  reportId: string;
  reporterName: string;
  targetType: string;
  targetId: string;
  reason: string;
  details: string;
  at: string;
  /** For reported reviews. */
  review: { rating: number; text: string; reply: string } | null;
  /** For reported messages, as the other person saw it. */
  message: { senderName: string; body: string } | null;
  /** For reported accounts. */
  userName: string | null;
  /** For artist profiles. */
  artistName: string | null;
  artistSlug: string | null;
}

export interface AdminSupportTicket {
  ticketId: string;
  at: string;
  status: "open" | "in_progress" | "resolved";
  category: string;
  role: string;
  subject: string;
  message: string;
  masked: boolean;
  bookingId: string | null;
  userName: string;
  /** Staff reply to this address by email. */
  userEmail: string;
}

export interface AdminChatFlag {
  flagId: string;
  conversationId: string;
  userName: string;
  strikeCount: number;
  at: string;
}

export interface AdminHeldArtist {
  artistUserId: string;
  name: string;
  slug: string;
  status: string;
  staffHold: boolean;
  strikes: number;
}

export interface AdminQuota {
  email: { day: string; count: number; limit: number };
  database: { dataBytes: number; indexBytes: number; storageBytes: number } | null;
  media: { name: string; used: number; limit: number | null; usedPercent: number | null }[] | null;
  lastJobRun: { ranAt: string; summary: Record<string, number | "failed"> } | null;
  /** Whatever is close to a free-plan limit; the server logs the same list. */
  warnings: QuotaWarning[];
}

export interface AdminApi {
  listPayoutQueue(status: "pending_manual" | "failed", after?: string): Promise<AdminPage<AdminPayout>>;
  revealPayoutMethod(payoutId: string): Promise<{ method: PayoutMethodInput; amountPaise: number }>;
  markPayoutPaid(payoutId: string, utr: string): Promise<unknown>;
  retryPayout(payoutId: string): Promise<unknown>;
  listPayoutSetupRequests(): Promise<AdminSetupRequest[]>;
  setLinkedAccount(input: { artistUserId: string; accountId?: string; status: LinkedAccountStatus }): Promise<unknown>;
  listDisputes(after?: string): Promise<AdminPage<AdminDisputeRow>>;
  getDispute(bookingId: string): Promise<AdminDispute>;
  decideDispute(input: DisputeDecision & { bookingId: string; note: string; acceptLoss?: boolean }): Promise<unknown>;
  listReports(queue: "reports" | "tattoo", after?: string): Promise<AdminPage<AdminReport>>;
  resolveReport(reportId: string): Promise<unknown>;
  decideReview(reportId: string, hide: boolean): Promise<unknown>;
  reviewTattooProfile(reportId: string, approve: boolean): Promise<unknown>;
  listChatFlags(after?: string): Promise<AdminPage<AdminChatFlag>>;
  getChatFlag(flagId: string): Promise<AdminChatLine[]>;
  resolveChatFlag(flagId: string): Promise<unknown>;
  listHeldArtists(after?: string): Promise<AdminPage<AdminHeldArtist>>;
  setArtistHold(artistUserId: string, action: "suspend" | "restore"): Promise<unknown>;
  listSupportTickets(status: AdminSupportTicket["status"] | undefined, after?: string): Promise<AdminPage<AdminSupportTicket>>;
  setSupportTicketStatus(ticketId: string, status: AdminSupportTicket["status"]): Promise<unknown>;
  getQuota(): Promise<AdminQuota>;
}

/** Rules for reporting and blocking. Shared by the API, the demo backend and the report dialog. */

export const REPORT_TARGET_TYPES = ["profile", "gig", "message", "review", "user"] as const;
export const DAILY_REPORT_LIMIT = 10;
export const READ_ONLY_MESSAGE = "This conversation is read-only.";

/** Reasons the system files reports under. A person can't use one, or they could pose as the system. */
const RESERVED_REASONS: readonly string[] = ["tattoo_hygiene_review", "spam_identical_applications"];

export function isReservedReportReason(reason: string): boolean {
  return RESERVED_REASONS.includes(reason.trim().toLowerCase());
}

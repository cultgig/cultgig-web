/**
 * The free plans Cultgig runs on, and when to start worrying about each. Shared by the server's
 * log warnings and the staff quota card.
 */
export const MONGO_FREE_BYTES = 512 * 1024 * 1024;
/** Resend's free daily allowance. The app stops itself a little earlier (EMAIL_DAILY_LIMIT). */
export const EMAIL_PROVIDER_DAILY_LIMIT = 100;
/** Cloudinary Free: 25 monthly credits (cloudinary.com/pricing, checked 5 Dec 2026). */
export const CLOUDINARY_FREE_CREDITS = 25;
export const WARN_AT_RATIO = 0.8;
export const JOBS_STALE_AFTER_MS = 30 * 60 * 1_000;
/** Atlas M0 caps at 100 operations a second; say something well before that. */
export const MONGO_OPS_WARN_PER_SECOND = 60;

export type QuotaWarningCode =
  | "database_size"
  | "email_near_limit"
  | "email_cap_reached"
  | "media_credits"
  | "jobs_stale";

export interface QuotaWarning {
  code: QuotaWarningCode;
  message: string;
}

export interface QuotaReadings {
  /** Null when the database didn't report it. */
  databaseDataBytes: number | null;
  emailsToday: number;
  /** Where the app itself stops sending. */
  emailCap: number;
  /** Null when Cloudinary didn't report credits. */
  mediaCredits: { used: number; limit: number | null } | null;
  /** Null when the jobs have never run. */
  jobsLastRanAt: Date | null;
}

const percent = (used: number, limit: number) => Math.round((used / limit) * 100);

export function quotaWarnings(readings: QuotaReadings, now = new Date()): QuotaWarning[] {
  const warnings: QuotaWarning[] = [];
  const { databaseDataBytes, emailsToday, emailCap, mediaCredits, jobsLastRanAt } = readings;

  if (databaseDataBytes !== null && databaseDataBytes >= MONGO_FREE_BYTES * WARN_AT_RATIO) {
    warnings.push({
      code: "database_size",
      message: `The database is at ${percent(databaseDataBytes, MONGO_FREE_BYTES)}% of the 512 MB free limit.`,
    });
  }
  if (emailsToday >= emailCap) {
    warnings.push({ code: "email_cap_reached", message: "Today's email limit is used up. Notifications are in-app only until tomorrow." });
  } else if (emailsToday >= EMAIL_PROVIDER_DAILY_LIMIT * WARN_AT_RATIO) {
    warnings.push({ code: "email_near_limit", message: `${emailsToday} of ${EMAIL_PROVIDER_DAILY_LIMIT} emails used today.` });
  }
  if (mediaCredits) {
    const limit = mediaCredits.limit ?? CLOUDINARY_FREE_CREDITS;
    if (mediaCredits.used >= limit * WARN_AT_RATIO) {
      warnings.push({ code: "media_credits", message: `Cloudinary credits are at ${percent(mediaCredits.used, limit)}% of ${limit}.` });
    }
  }
  if (!jobsLastRanAt) {
    warnings.push({ code: "jobs_stale", message: "The scheduled jobs have never run." });
  } else if (now.valueOf() - jobsLastRanAt.valueOf() > JOBS_STALE_AFTER_MS) {
    const minutes = Math.floor((now.valueOf() - jobsLastRanAt.valueOf()) / 60_000);
    warnings.push({ code: "jobs_stale", message: `The scheduled jobs last ran ${minutes} minutes ago.` });
  }
  return warnings;
}

export const UPLOADS_PAUSED_MESSAGE = "Uploads are paused for a moment — add a link instead.";
export const MAINTENANCE_MESSAGE = "Cultgig is under maintenance. You can look around, but changes are paused. Please try again soon.";
export const UNAVAILABLE_MESSAGE = "Cultgig is having trouble right now. Please try again in a moment.";

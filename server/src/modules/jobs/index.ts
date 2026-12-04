import { randomUUID } from "node:crypto";
import { addCalendarDays, istDateOnly, istDateTimeToDate } from "../../../../src/domain/availability";
import { logger } from "../../lib/logger";
import { JobLockModel } from "../../models/Marketplace";
import { autoCompleteBookings, cancelUnpaidBookings, releaseDuePayouts, startDueEvents } from "../bookings/system";
import { expireInquiries } from "../inquiries/actions";
import { cleanupMediaAssets, type MediaCloudinaryAdapter } from "../media/actions";
import {
  processPendingNotificationEmails,
  queueDailyGigMatchDigests,
  queueDueEventReminders,
} from "../notifications";
import { expirePendingOffers } from "../proposals/actions";

const RUN_LOCK = "runDueJobs";
const DIGEST_LOCK = "gigMatchDigest";
/** A crashed run blocks the next one for at most this long. */
const RUN_LOCK_MS = 10 * 60 * 1_000;

/** In the order they run. Emails go last so they include what earlier steps queued. */
export const JOB_STEPS = [
  "offersExpired",
  "unpaidBookingsCancelled",
  "eventsStarted",
  "bookingsAutoCompleted",
  "payoutsReleasable",
  "eventReminders",
  "inquiriesExpired",
  "gigMatchDigests",
  "paymentsReconciled",
  "mediaRemoved",
  "notificationEmails",
] as const;

export type JobStep = (typeof JOB_STEPS)[number];
export type JobSummary = Record<JobStep, number | "failed">;

export interface JobDependencies {
  media?: MediaCloudinaryAdapter;
  /** Replace individual steps, for tests. */
  steps?: Partial<Record<JobStep, (now: Date) => Promise<number>>>;
}

/** Take a named lease. Returns an owner token, or null while someone else holds it. */
async function acquireLock(name: string, now: Date, until: Date): Promise<string | null> {
  // The unique index on `name` is what makes the upsert exclusive; make sure it exists first.
  await JobLockModel.init();
  const owner = randomUUID();
  try {
    await JobLockModel.updateOne(
      { name, lockedUntil: { $lte: now } },
      { $set: { lockedUntil: until, owner } },
      { upsert: true },
    ).exec();
    return owner;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) return null;
    throw error;
  }
}

async function releaseLock(name: string, owner: string): Promise<void> {
  await JobLockModel.updateOne({ name, owner }, { $set: { lockedUntil: new Date(0), owner: "" } }).exec();
}

/** The digest goes out on the first run of each IST day. */
async function sendDailyGigDigest(now: Date): Promise<number> {
  const tomorrow = istDateTimeToDate(addCalendarDays(istDateOnly(now), 1), "00:00");
  const owner = await acquireLock(DIGEST_LOCK, now, tomorrow);
  if (!owner) return 0;
  try {
    return await queueDailyGigMatchDigests(now);
  } catch (error) {
    await releaseLock(DIGEST_LOCK, owner);
    throw error;
  }
}

/**
 * Prompt 24 (payment reconciliation) fills this in. When it does, it should run before unpaid
 * bookings are cancelled, so a missed webhook can't cancel a paid booking.
 */
async function reconcileStalePayments(): Promise<number> {
  return 0;
}

/**
 * Everything that happens because time has passed. Every step is safe to repeat, one failing step
 * never stops the others, and a database lease stops two runs overlapping.
 * Returns null when another run holds the lease.
 */
export async function runDueJobs(now = new Date(), dependencies: JobDependencies = {}): Promise<JobSummary | null> {
  const owner = await acquireLock(RUN_LOCK, now, new Date(now.valueOf() + RUN_LOCK_MS));
  if (!owner) return null;
  const steps: Record<JobStep, (at: Date) => Promise<number>> = {
    offersExpired: expirePendingOffers,
    unpaidBookingsCancelled: cancelUnpaidBookings,
    eventsStarted: startDueEvents,
    bookingsAutoCompleted: autoCompleteBookings,
    payoutsReleasable: releaseDuePayouts,
    eventReminders: queueDueEventReminders,
    inquiriesExpired: expireInquiries,
    gigMatchDigests: sendDailyGigDigest,
    paymentsReconciled: reconcileStalePayments,
    mediaRemoved: (at) => cleanupMediaAssets(dependencies.media, at),
    notificationEmails: () => processPendingNotificationEmails(),
    ...dependencies.steps,
  };
  const summary = {} as JobSummary;
  try {
    for (const step of JOB_STEPS) {
      try {
        summary[step] = await steps[step](now);
      } catch (error) {
        summary[step] = "failed";
        logger.error({ step, error: error instanceof Error ? error.message : "Unknown error" }, "Job step failed.");
      }
    }
  } finally {
    await releaseLock(RUN_LOCK, owner);
  }
  return summary;
}

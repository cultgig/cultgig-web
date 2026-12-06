import { addCalendarDays, istDateOnly, istDateTimeToDate } from "../../../../src/domain/availability";
import { acquireLock, releaseLock } from "../../lib/lease";
import { logger } from "../../lib/logger";
import { JobRunModel } from "../../models/Marketplace";
import { autoCompleteBookings, cancelUnpaidBookings, releaseDuePayouts, startDueEvents } from "../bookings/system";
import { expireInquiries } from "../inquiries/actions";
import { cleanupMediaAssets, type MediaCloudinaryAdapter } from "../media/actions";
import {
  processPendingNotificationEmails,
  queueDailyGigMatchDigests,
  queueDueEventReminders,
  queueDueReviewReminders,
} from "../notifications";
import { processPayouts } from "../payouts/release";
import { defaultPaymentGateway, type RazorpayGateway } from "../payments/gateway";
import { reconcilePayments } from "../payments/reconcile";
import { expirePendingOffers } from "../proposals/actions";

const RUN_LOCK = "runDueJobs";
const DIGEST_LOCK = "gigMatchDigest";
/** A crashed run blocks the next one for at most this long. */
const RUN_LOCK_MS = 10 * 60 * 1_000;

/** In the order they run. Emails go last so they include what earlier steps queued. */
export const JOB_STEPS = [
  "offersExpired",
  // Before cancelling, so a missed webhook can't cancel a booking that was paid.
  "paymentsReconciled",
  "unpaidBookingsCancelled",
  "eventsStarted",
  "bookingsAutoCompleted",
  "payoutsReleasable",
  "payoutsProcessed",
  "eventReminders",
  "reviewReminders",
  "inquiriesExpired",
  "gigMatchDigests",
  "mediaRemoved",
  "notificationEmails",
] as const;

export type JobStep = (typeof JOB_STEPS)[number];
export type JobSummary = Record<JobStep, number | "failed">;

export interface JobDependencies {
  media?: MediaCloudinaryAdapter;
  payments?: RazorpayGateway | null;
  /** Replace individual steps, for tests. */
  steps?: Partial<Record<JobStep, (now: Date) => Promise<number>>>;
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
    payoutsProcessed: (at) => processPayouts(at, dependencies.payments === undefined ? defaultPaymentGateway() : dependencies.payments),
    eventReminders: queueDueEventReminders,
    reviewReminders: queueDueReviewReminders,
    inquiriesExpired: expireInquiries,
    gigMatchDigests: sendDailyGigDigest,
    paymentsReconciled: (at) => reconcilePayments(at, dependencies.payments === undefined ? defaultPaymentGateway() : dependencies.payments),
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
    await JobRunModel.updateOne({ name: RUN_LOCK }, { $set: { ranAt: now, summary } }, { upsert: true }).exec();
  } finally {
    await releaseLock(RUN_LOCK, owner);
  }
  return summary;
}

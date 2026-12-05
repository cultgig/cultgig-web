import type { NotificationMilestone } from "../types/marketplace";

/** Which stored notification types mark an artist funnel moment. */
export function notificationMilestone(type: string): NotificationMilestone | undefined {
  if (type === "booking_confirmed" || type === "review_received") return type;
  return type === "payout_paid" ? "payout_received" : undefined;
}

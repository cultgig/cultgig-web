import { z } from "zod";
import { WebhookEventModel } from "../../models/Marketplace";
import { inTransaction } from "../bookings/lifecycle";
import { applyTransfer } from "../payouts/route";
import { paymentEntitySchema, refundEntitySchema, transferEntitySchema } from "./gateway";
import { applyCapturedPayment, applyFailedPayment, applyRefund, NOTHING, type SettleContext, type SettleOutcome } from "./settle";

export const razorpayEventSchema = z.object({
  event: z.string().min(1).max(160),
  payload: z.record(z.string(), z.unknown()),
});

export type RazorpayEvent = z.infer<typeof razorpayEventSchema>;

const entityOf = (event: RazorpayEvent, key: "payment" | "refund" | "transfer"): unknown =>
  (event.payload[key] as { entity?: unknown } | undefined)?.entity;

async function dispatch(event: RazorpayEvent, context: SettleContext): Promise<SettleOutcome> {
  switch (event.event) {
    case "payment.captured":
    case "order.paid":
      return applyCapturedPayment(paymentEntitySchema.parse(entityOf(event, "payment")), context);
    case "payment.failed":
      return applyFailedPayment(paymentEntitySchema.parse(entityOf(event, "payment")), context);
    case "refund.processed":
    case "refund.failed":
      return applyRefund(refundEntitySchema.parse(entityOf(event, "refund")), context);
    case "transfer.processed":
    case "transfer.failed":
      return { changed: await applyTransfer(transferEntitySchema.parse(entityOf(event, "transfer")), context), refundIds: [] };
    default:
      return NOTHING;
  }
}

function isRepeatedEvent(error: unknown): boolean {
  const failure = error as { code?: unknown; keyPattern?: Record<string, unknown> } | null;
  return failure?.code === 11000 && Boolean(failure.keyPattern?.eventId);
}

/**
 * Record the event and act on it in one transaction. If anything fails, the record goes too, so a
 * redelivery is not mistaken for a repeat.
 */
export async function processRazorpayEvent(input: {
  eventId: string;
  event: RazorpayEvent;
  payloadHash: string;
  now?: Date;
}): Promise<SettleOutcome & { repeated: boolean }> {
  const { eventId, event, payloadHash, now = new Date() } = input;
  try {
    const outcome = await inTransaction(async (session) => {
      await WebhookEventModel.create([{
        provider: "razorpay",
        eventId,
        type: event.event,
        payloadHash,
        processedAt: now,
      }], { session });
      return dispatch(event, { session, now, eventId });
    });
    return { ...outcome, repeated: false };
  } catch (error) {
    if (isRepeatedEvent(error)) return { ...NOTHING, repeated: true };
    throw error;
  }
}

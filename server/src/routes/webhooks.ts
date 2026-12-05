import { trusted } from "../lib/db";
import { createHash } from "node:crypto";
import { Router } from "express";
import { Webhook } from "svix";
import { z } from "zod";
import { env } from "../config/env";
import { DomainError } from "../lib/errors";
import { logger } from "../lib/logger";
import { WebhookEventModel } from "../models/Marketplace";
import { UserModel } from "../models/User";
import { processRazorpayEvent, razorpayEventSchema } from "../modules/payments/events";
import { paymentGatewayForRequest, verifyHmacSignature } from "../modules/payments/gateway";
import { submitRefund } from "../modules/payments/settle";
import { ensureHeldTransfer } from "../modules/payouts/route";

const clerkUserPayloadSchema = z.object({
  id: z.string().min(1),
  primary_email_address_id: z.string().nullable().optional(),
  email_addresses: z.array(z.object({
    id: z.string(),
    email_address: z.string(),
  })).optional().default([]),
  first_name: z.string().nullable().optional(),
  last_name: z.string().nullable().optional(),
  username: z.string().nullable().optional(),
  image_url: z.string().nullable().optional(),
});

const clerkEventSchema = z.object({
  type: z.string(),
  data: z.unknown(),
});

function clerkProfile(data: z.infer<typeof clerkUserPayloadSchema>) {
  const primaryEmail = data.email_addresses.find((item) => item.id === data.primary_email_address_id)?.email_address;
  const name = [data.first_name, data.last_name].filter((part): part is string => Boolean(part?.trim())).join(" ")
    || data.username?.trim()
    || "Cultgig user";
  return {
    email: primaryEmail ?? data.email_addresses[0]?.email_address ?? "",
    name,
    avatarUrl: data.image_url ?? "",
  };
}

export function createWebhooksRouter(
  webhookSecret = env.CLERK_WEBHOOK_SECRET,
  razorpaySecret = env.RAZORPAY_WEBHOOK_SECRET,
) {
  const router = Router();

  router.post("/clerk", async (request, response, next) => {
    if (!Buffer.isBuffer(request.body)) {
      next(new DomainError("invalid_input", "Webhook body must be raw JSON bytes."));
      return;
    }
    if (!webhookSecret) {
      next(new DomainError("not_configured", "Clerk webhooks are not configured."));
      return;
    }

    try {
      new Webhook(webhookSecret).verify(request.body, {
        "svix-id": request.get("svix-id") ?? "",
        "svix-timestamp": request.get("svix-timestamp") ?? "",
        "svix-signature": request.get("svix-signature") ?? "",
      });
    } catch {
      next(new DomainError("invalid_input", "Webhook signature verification failed."));
      return;
    }

    let event: z.infer<typeof clerkEventSchema>;
    try {
      event = clerkEventSchema.parse(JSON.parse(request.body.toString("utf8")));
    } catch {
      next(new DomainError("invalid_input", "Webhook event is invalid."));
      return;
    }

    // Svix signs the id and a timestamp (old ones fail verification); the id stops a repeat
    // inside that window from putting old profile details back.
    const eventId = request.get("svix-id")!.slice(0, 200);
    const key = { provider: "clerk", eventId };
    try {
      if (await WebhookEventModel.exists(key)) {
        response.status(200).json({ ok: true });
        return;
      }
      if (event.type === "user.updated") {
        const user = clerkUserPayloadSchema.parse(event.data);
        await UserModel.updateOne(
          { clerkUserId: user.id, status: trusted({ $ne: "deleted" }) },
          { $set: clerkProfile(user) },
        ).exec();
      } else if (event.type === "user.deleted") {
        const deleted = z.object({ id: z.string().min(1) }).parse(event.data);
        await UserModel.updateOne(
          { clerkUserId: deleted.id },
          { $set: { status: "deleted", email: "", name: "", avatarUrl: "", city: "", contactPhone: "", roles: [] } },
        ).exec();
      }

      // Recorded after the work, which is safe to repeat, so a failure is retried by Clerk.
      await WebhookEventModel.updateOne(
        key,
        { $setOnInsert: { type: event.type, processedAt: new Date(), payloadHash: createHash("sha256").update(request.body).digest("hex") } },
        { upsert: true },
      ).exec();

      request.log.info({ provider: "clerk", eventType: event.type, outcome: "success" });
      response.status(200).json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.post("/razorpay", async (request, response, next) => {
    const body: unknown = request.body;
    if (!Buffer.isBuffer(body)) {
      next(new DomainError("invalid_input", "Webhook body must be raw JSON bytes."));
      return;
    }
    if (!razorpaySecret) {
      next(new DomainError("not_configured", "Razorpay webhooks are not configured."));
      return;
    }
    // Checked against the exact bytes received, before anything parses them.
    if (!verifyHmacSignature(razorpaySecret, body, request.get("x-razorpay-signature") ?? "")) {
      next(new DomainError("invalid_input", "Webhook signature verification failed."));
      return;
    }
    const eventId = request.get("x-razorpay-event-id")?.trim() ?? "";
    let event: z.infer<typeof razorpayEventSchema>;
    try {
      event = razorpayEventSchema.parse(JSON.parse(body.toString("utf8")));
      if (!eventId || eventId.length > 200) throw new Error("Missing event id.");
    } catch {
      next(new DomainError("invalid_input", "Webhook event is invalid."));
      return;
    }

    // Razorpay waits 5 seconds. A genuine event is always acknowledged; if handling it fails,
    // nothing was stored and the reconcile job picks the payment up.
    try {
      const outcome = await processRazorpayEvent({
        eventId,
        event,
        payloadHash: createHash("sha256").update(body).digest("hex"),
      });
      response.status(200).json({ ok: true });
      logger.info({ provider: "razorpay", eventId, eventType: event.event, outcome: outcome.repeated ? "repeated" : "success" });
      const gateway = paymentGatewayForRequest(request);
      for (const refundId of outcome.refundIds) {
        // Sent after the reply; anything that fails stays pending for the reconcile job.
        void submitRefund(refundId, gateway).catch((error: unknown) => {
          logger.error({ eventId, refundId, error: error instanceof Error ? error.message : "Unknown error" }, "Refund follow-up failed.");
        });
      }
      for (const payoutId of outcome.transferPayoutIds ?? []) {
        // The job runner makes any transfer this misses.
        void ensureHeldTransfer(payoutId, gateway).catch((error: unknown) => {
          logger.error({ eventId, payoutId, error: error instanceof Error ? error.message : "Unknown error" }, "Transfer follow-up failed.");
        });
      }
    } catch (error) {
      logger.error({ provider: "razorpay", eventId, eventType: event.event, error: error instanceof Error ? error.message : "Unknown error" }, "Razorpay webhook handling failed.");
      if (!response.headersSent) response.status(200).json({ ok: true });
    }
  });

  return router;
}

export const webhooksRouter = createWebhooksRouter();

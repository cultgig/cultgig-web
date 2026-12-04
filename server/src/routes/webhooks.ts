import { Router } from "express";
import { Webhook } from "svix";
import { z } from "zod";
import { env } from "../config/env";
import { DomainError } from "../lib/errors";
import { UserModel } from "../models/User";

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

export function createWebhooksRouter(webhookSecret = env.CLERK_WEBHOOK_SECRET) {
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

    try {
      if (event.type === "user.updated") {
        const user = clerkUserPayloadSchema.parse(event.data);
        await UserModel.updateOne(
          { clerkUserId: user.id, status: { $ne: "deleted" } },
          { $set: clerkProfile(user) },
        ).exec();
      } else if (event.type === "user.deleted") {
        const deleted = z.object({ id: z.string().min(1) }).parse(event.data);
        await UserModel.updateOne(
          { clerkUserId: deleted.id },
          { $set: { status: "deleted", email: "", name: "", avatarUrl: "", roles: [] } },
        ).exec();
      }

      request.log.info({ provider: "clerk", eventType: event.type, outcome: "success" });
      response.status(200).json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.post("/razorpay", (_request, _response, next) => {
    next(new DomainError("not_configured", "Razorpay webhook handling is not configured."));
  });

  return router;
}

export const webhooksRouter = createWebhooksRouter();

import { Router } from "express";
import { Webhook } from "svix";
import { env } from "../config/env";
import { DomainError } from "../lib/errors";

export const webhooksRouter = Router();

webhooksRouter.post("/clerk", (request, _response, next) => {
  if (!Buffer.isBuffer(request.body)) {
    next(new DomainError("invalid_input", "Webhook body must be raw JSON bytes."));
    return;
  }
  if (!env.CLERK_WEBHOOK_SECRET) {
    next(new DomainError("not_configured", "Clerk webhooks are not configured."));
    return;
  }

  try {
    const webhook = new Webhook(env.CLERK_WEBHOOK_SECRET);
    webhook.verify(request.body, {
      "svix-id": request.get("svix-id") ?? "",
      "svix-timestamp": request.get("svix-timestamp") ?? "",
      "svix-signature": request.get("svix-signature") ?? "",
    });
    next(new DomainError("not_configured", "Clerk webhook event handling is not configured."));
  } catch {
    next(new DomainError("forbidden", "Webhook signature verification failed."));
  }
});

webhooksRouter.post("/razorpay", (_request, _response, next) => {
  next(new DomainError("not_configured", "Razorpay webhook handling is not configured."));
});

import { Router } from "express";
import { z } from "zod";
import { DomainError } from "../lib/errors";
import { requireUser } from "../middleware/auth";
import { limitPerMinute } from "../middleware/rateLimit";
import { paymentGatewayForRequest } from "../modules/payments/gateway";
import { verifyCheckout } from "../modules/payments/orders";

const verifyInput = z.object({
  orderId: z.string().trim().min(1).max(128),
  paymentId: z.string().trim().min(1).max(128),
  signature: z.string().trim().min(1).max(256),
}).strict();

export function createPaymentsRouter(): Router {
  const router = Router();
  router.use(limitPerMinute(30));
  router.post("/verify", async (request, response, next) => {
    try {
      const user = await requireUser(request);
      const parsed = verifyInput.safeParse(request.body);
      if (!parsed.success) throw new DomainError("invalid_input", "The payment response is invalid.");
      response.json({ ok: true, data: await verifyCheckout(user, parsed.data, paymentGatewayForRequest(request)) });
    } catch (error) {
      next(error);
    }
  });
  return router;
}

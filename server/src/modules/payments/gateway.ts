import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import Razorpay from "razorpay";
import { z } from "zod";
import { env } from "../../config/env";

/**
 * Everything that talks to Razorpay. Names and shapes checked against razorpay.com/docs in
 * December 2026; see docs/PAYMENTS_TEST.md for the pages.
 */

const API_BASE = "https://api.razorpay.com/v1";
const TIMEOUT_MS = 10_000;

export const orderSchema = z.object({
  id: z.string().min(1),
  amount: z.number().int(),
  currency: z.string(),
  receipt: z.string().nullish(),
  status: z.string(),
});

export const paymentEntitySchema = z.object({
  id: z.string().min(1).max(128),
  order_id: z.string().max(128).nullish(),
  amount: z.number().int().nonnegative(),
  currency: z.string(),
  status: z.string(),
  amount_refunded: z.number().int().nonnegative().nullish(),
  /** Unix seconds. */
  created_at: z.number(),
});

export const refundEntitySchema = z.object({
  id: z.string().min(1).max(128),
  payment_id: z.string().min(1).max(128),
  amount: z.number().int().nonnegative(),
  status: z.string(),
  /** An object, or an empty array when there are none. */
  notes: z.unknown(),
});

/** A Route transfer, as returned by the API and carried by transfer.* webhooks. */
export const transferEntitySchema = z.object({
  id: z.string().min(1).max(128),
  source: z.string().max(128).nullish(),
  recipient: z.string().max(128).nullish(),
  amount: z.number().int().nonnegative(),
  /** The API reference calls this `transfer_status` in places and `status` in its examples. */
  status: z.string().nullish(),
  transfer_status: z.string().nullish(),
  settlement_status: z.string().nullish(),
  on_hold: z.union([z.boolean(), z.number()]).nullish(),
  notes: z.unknown(),
});

export type RazorpayTransferEntity = z.infer<typeof transferEntitySchema>;
export type RazorpayOrder = z.infer<typeof orderSchema>;
export type RazorpayPaymentEntity = z.infer<typeof paymentEntitySchema>;
export type RazorpayRefundEntity = z.infer<typeof refundEntitySchema>;

/** Razorpay answered with an error. Carries no request data, so it is safe to log. */
export class RazorpayError extends Error {
  constructor(readonly statusCode: number, description: string) {
    super(description.slice(0, 300));
    this.name = "RazorpayError";
  }
}

export interface RazorpayGateway {
  readonly keyId: string;
  readonly keySecret: string;
  createOrder(input: { amountPaise: number; receipt: string; notes: Record<string, string> }): Promise<RazorpayOrder>;
  findOrdersByReceipt(receipt: string): Promise<RazorpayOrder[]>;
  fetchOrderPayments(orderId: string): Promise<RazorpayPaymentEntity[]>;
  createRefund(input: {
    paymentId: string;
    amountPaise: number;
    idempotencyKey: string;
    notes: Record<string, string>;
  }): Promise<RazorpayRefundEntity>;
  fetchRefund(refundId: string): Promise<RazorpayRefundEntity>;
  createTransfer(input: {
    paymentId: string;
    accountId: string;
    amountPaise: number;
    onHold: boolean;
    notes: Record<string, string>;
  }): Promise<RazorpayTransferEntity>;
  fetchPaymentTransfers(paymentId: string): Promise<RazorpayTransferEntity[]>;
  fetchTransfer(transferId: string): Promise<RazorpayTransferEntity>;
  releaseTransfer(transferId: string): Promise<RazorpayTransferEntity>;
  /** The whole amount goes back to Cultgig's balance. */
  reverseTransfer(transferId: string): Promise<void>;
}

/** Hex HMAC-SHA256, compared in constant time. */
export function verifyHmacSignature(secret: string, message: string | Buffer, signature: string): boolean {
  const expected = Buffer.from(createHmac("sha256", secret).update(message).digest("hex"));
  const supplied = Buffer.from(signature);
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

/** The SDK has no timeout of its own, and rejects with a plain object. */
async function viaSdk(call: PromiseLike<unknown>): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new RazorpayError(504, "Razorpay did not answer in time.")), TIMEOUT_MS);
  });
  try {
    return await Promise.race([call, timeout]);
  } catch (error) {
    if (error instanceof RazorpayError) throw error;
    const failure = error as { statusCode?: unknown; error?: { description?: unknown } };
    throw new RazorpayError(
      typeof failure.statusCode === "number" ? failure.statusCode : 502,
      typeof failure.error?.description === "string" ? failure.error.description : "Razorpay request failed.",
    );
  } finally {
    clearTimeout(timer);
  }
}

export function createRazorpayGateway(keys: { keyId: string; keySecret: string }): RazorpayGateway {
  const sdk = new Razorpay({ key_id: keys.keyId, key_secret: keys.keySecret });
  const authorization = `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString("base64")}`;

  /** For the calls the SDK can't make faithfully. */
  async function call(method: "GET" | "POST" | "PATCH", path: string, body?: unknown, headers?: Record<string, string>): Promise<unknown> {
    const response = await fetch(`${API_BASE}${path}`, {
      method,
      headers: { Authorization: authorization, ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const result: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const description = (result as { error?: { description?: unknown } } | null)?.error?.description;
      throw new RazorpayError(response.status, typeof description === "string" ? description : "Razorpay request failed.");
    }
    return result;
  }
  const transferList = z.object({ items: z.array(transferEntitySchema) });

  return {
    keyId: keys.keyId,
    keySecret: keys.keySecret,

    async createOrder({ amountPaise, receipt, notes }) {
      return orderSchema.parse(await viaSdk(sdk.orders.create({ amount: amountPaise, currency: "INR", receipt, notes })));
    },

    async findOrdersByReceipt(receipt) {
      const result = await viaSdk(sdk.orders.all({ receipt }));
      return z.object({ items: z.array(orderSchema) }).parse(result).items;
    },

    async fetchOrderPayments(orderId) {
      const result = await viaSdk(sdk.orders.fetchPayments(orderId));
      return z.object({ items: z.array(paymentEntitySchema) }).parse(result).items;
    },

    // Not through the SDK: it drops custom headers, and so can't send X-Refund-Idempotency.
    async createRefund({ paymentId, amountPaise, idempotencyKey, notes }) {
      return refundEntitySchema.parse(await call(
        "POST",
        `/payments/${encodeURIComponent(paymentId)}/refund`,
        { amount: amountPaise, receipt: idempotencyKey, notes },
        { "X-Refund-Idempotency": idempotencyKey },
      ));
    },

    // Razorpay documents no idempotency key for this one; the caller looks for an earlier transfer first.
    async createTransfer({ paymentId, accountId, amountPaise, onHold, notes }) {
      const result = await call("POST", `/payments/${encodeURIComponent(paymentId)}/transfers`, {
        transfers: [{ account: accountId, amount: amountPaise, currency: "INR", notes, on_hold: onHold }],
      });
      return transferList.parse(result).items[0] ?? transferEntitySchema.parse(null);
    },

    async fetchPaymentTransfers(paymentId) {
      return transferList.parse(await call("GET", `/payments/${encodeURIComponent(paymentId)}/transfers`)).items;
    },

    async fetchTransfer(transferId) {
      return transferEntitySchema.parse(await call("GET", `/transfers/${encodeURIComponent(transferId)}`));
    },

    async releaseTransfer(transferId) {
      return transferEntitySchema.parse(await call("PATCH", `/transfers/${encodeURIComponent(transferId)}`, { on_hold: false }));
    },

    async reverseTransfer(transferId) {
      await call("POST", `/transfers/${encodeURIComponent(transferId)}/reversals`, {});
    },

    async fetchRefund(refundId) {
      return refundEntitySchema.parse(await viaSdk(sdk.refunds.fetch(refundId)));
    },
  };
}

let configured: RazorpayGateway | null | undefined;

/** Built from the environment. Null without keys, and under test so no test can reach Razorpay. */
export function defaultPaymentGateway(): RazorpayGateway | null {
  if (configured === undefined) {
    configured = env.NODE_ENV !== "test" && env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET
      ? createRazorpayGateway({ keyId: env.RAZORPAY_KEY_ID, keySecret: env.RAZORPAY_KEY_SECRET })
      : null;
  }
  return configured;
}

export function paymentGatewayForRequest(request: Request): RazorpayGateway | null {
  const injected = request.app.locals.paymentGateway as RazorpayGateway | null | undefined;
  return injected === undefined ? defaultPaymentGateway() : injected;
}

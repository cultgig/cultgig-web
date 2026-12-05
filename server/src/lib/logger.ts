import pino, { type DestinationStream } from "pino";

const SECRET_FIELDS = [
  // Payout details and PAN: never meant to be logged, and censored if they ever are.
  "upiId", "accountNumber", "accountHolder", "ifsc", "pan", "payoutMethod",
  "authorization", "cookie", "token", "signature", "password", "secret", "apiSecret",
  "x-cron-secret", "x-razorpay-signature", "x-clerk-signature", "svix-signature", "razorpay_signature",
];

const path = (field: string) => /^[A-Za-z_$][\w$]*$/.test(field) ? `.${field}` : `["${field}"]`;

export const REDACT_PATHS = [
  ...SECRET_FIELDS.flatMap((field) => {
    const suffix = path(field);
    return [suffix.startsWith(".") ? suffix.slice(1) : suffix, `*${suffix}`, `*.*${suffix}`];
  }),
  "req.headers.authorization",
  "req.headers.cookie",
];

/** `destination` lets a test read what would have been written. */
export function createLogger(destination?: DestinationStream) {
  return pino({
    level: process.env.LOG_LEVEL ?? "info",
    redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
  }, destination);
}

export const logger = createLogger();

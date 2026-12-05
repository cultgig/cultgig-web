import pino from "pino";

export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers.x-clerk-signature",
  "req.headers.x-razorpay-signature",
  "req.headers['x-cron-secret']",
  "req.headers.svix-signature",
  "headers.authorization",
  // Payout details and PAN: never meant to be logged, and censored if they ever are.
  ...["upiId", "accountNumber", "accountHolder", "ifsc", "pan", "payoutMethod"].flatMap((field) => [
    field,
    `*.${field}`,
    `*.*.${field}`,
  ]),
];

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
});

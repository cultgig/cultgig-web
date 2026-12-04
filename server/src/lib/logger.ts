import pino from "pino";

export const REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers.x-clerk-signature",
  "req.headers.x-razorpay-signature",
  "req.headers['x-cron-secret']",
  "req.headers.svix-signature",
  "headers.authorization",
];

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
});

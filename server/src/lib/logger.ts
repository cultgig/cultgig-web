import pino from "pino";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "req.headers.x-clerk-signature",
      "req.headers.x-razorpay-signature",
      "req.headers['x-cron-secret']",
      "req.headers.svix-signature",
      "headers.authorization",
    ],
    censor: "[REDACTED]",
  },
});

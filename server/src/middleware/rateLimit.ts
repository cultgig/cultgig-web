import rateLimit from "express-rate-limit";

export const globalRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  // Razorpay stops delivering after enough failures, and every call is signature-checked.
  skip: (request) => request.path === "/webhooks/razorpay",
});

import dotenv from "dotenv";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const serverRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
dotenv.config({ path: resolve(serverRoot, ".env") });
dotenv.config({ path: resolve(serverRoot, "../.env") });

const optionalText = z.preprocess(
  (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().trim().optional(),
);

const optionalUrl = z.preprocess(
  (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().url().optional(),
);

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  APP_URL: optionalUrl,
  CORS_ORIGINS: optionalText,
  /** Proxies in front of the server. Defaults to 1 in production (the host's load balancer). */
  TRUST_PROXY_HOPS: z.preprocess((value) => value === "" ? undefined : value, z.coerce.number().int().min(0).max(5).optional()),
  MONGODB_URI: optionalText,
  MONGODB_DB: optionalText,
  CLERK_SECRET_KEY: optionalText,
  CLERK_PUBLISHABLE_KEY: optionalText,
  CLERK_WEBHOOK_SECRET: optionalText,
  CLOUDINARY_CLOUD_NAME: optionalText,
  CLOUDINARY_API_KEY: optionalText,
  CLOUDINARY_API_SECRET: optionalText,
  CLOUDINARY_UPLOAD_PRESET: optionalText,
  RAZORPAY_KEY_ID: optionalText,
  RAZORPAY_KEY_SECRET: optionalText,
  RAZORPAY_WEBHOOK_SECRET: optionalText,
  /** Only "true" lets live (rzp_live_) keys take money. */
  PAYMENTS_ENABLED: optionalText,
  PAYOUT_MODE: z.enum(["route", "manual"]).default("manual"),
  /** 32 random bytes (64 hex characters or base64). Encrypts artists' UPI and bank details. */
  PAYOUT_DATA_KEY: optionalText,
  RESEND_API_KEY: optionalText,
  EMAIL_FROM: optionalText,
  GRIEVANCE_EMAIL: optionalText,
  CRON_SECRET: optionalText,
  MAINTENANCE_MODE: optionalText,
  ADMIN_USER_IDS: z.string().default(""),
});

export type ServerEnvironment = Omit<z.infer<typeof environmentSchema>, "APP_URL" | "MONGODB_DB" | "CORS_ORIGINS" | "ADMIN_USER_IDS" | "TRUST_PROXY_HOPS" | "MAINTENANCE_MODE"> & {
  MAINTENANCE_MODE: boolean;
  APP_URL: string;
  MONGODB_DB: string;
  CORS_ORIGINS: string[];
  ADMIN_USER_IDS: string[];
  TRUST_PROXY_HOPS: number;
};

const parsed = environmentSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  throw new Error(`Invalid server environment:\n- ${issues.join("\n- ")}`);
}

const raw = parsed.data;
const productionRequired: (keyof typeof raw)[] = [
  "APP_URL",
  "MONGODB_DB",
  "MONGODB_URI",
  "CORS_ORIGINS",
  "CLERK_SECRET_KEY",
  "CLERK_PUBLISHABLE_KEY",
  "CLERK_WEBHOOK_SECRET",
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET",
  "CLOUDINARY_UPLOAD_PRESET",
  "RAZORPAY_KEY_ID",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
  "RESEND_API_KEY",
  "EMAIL_FROM",
  "CRON_SECRET",
];
const missingProduction: string[] = raw.NODE_ENV === "production"
  ? productionRequired.filter((key) => !raw[key])
  : [];

const corsOrigins = (raw.CORS_ORIGINS ?? "http://localhost:3000").split(",").map((origin) => origin.trim()).filter(Boolean);
if (raw.NODE_ENV === "production" && corsOrigins.includes("*")) {
  missingProduction.push("CORS_ORIGINS (wildcard is forbidden in production)");
}
if (raw.NODE_ENV === "production" && corsOrigins.length === 0) {
  missingProduction.push("CORS_ORIGINS");
}

// Optional so a deploy without it still starts; saving a payout method then says "not configured".
if (raw.PAYOUT_DATA_KEY && !/^([a-f\d]{64}|[A-Za-z\d+/]{43}=)$/i.test(raw.PAYOUT_DATA_KEY)) {
  missingProduction.push("PAYOUT_DATA_KEY (must be 32 bytes as 64 hex characters or base64)");
}

if (missingProduction.length) {
  throw new Error(`Missing or invalid production environment variables:\n- ${missingProduction.join("\n- ")}`);
}

export const env: ServerEnvironment = {
  ...raw,
  /** Writes answer 503 while this is on. */
  MAINTENANCE_MODE: raw.MAINTENANCE_MODE === "true",
  APP_URL: raw.APP_URL ?? "http://localhost:3000",
  MONGODB_DB: raw.MONGODB_DB ?? "cultgig",
  CORS_ORIGINS: corsOrigins,
  TRUST_PROXY_HOPS: raw.TRUST_PROXY_HOPS ?? (raw.NODE_ENV === "production" ? 1 : 0),
  ADMIN_USER_IDS: raw.ADMIN_USER_IDS.split(",").map((id) => id.trim()).filter(Boolean),
};

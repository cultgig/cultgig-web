import "dotenv/config";
import { z } from "zod";

const optionalText = z.preprocess(
  (value) => typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().trim().optional(),
);

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  APP_URL: z.string().url().default("http://localhost:3000"),
  CORS_ORIGINS: z.string().default("http://localhost:3000"),
  MONGODB_URI: optionalText,
  MONGODB_DB: z.string().trim().min(1).default("cultgig"),
  CLERK_SECRET_KEY: optionalText,
  CLERK_PUBLISHABLE_KEY: optionalText,
  CLERK_WEBHOOK_SECRET: optionalText,
  CLOUDINARY_CLOUD_NAME: optionalText,
  CLOUDINARY_API_KEY: optionalText,
  CLOUDINARY_API_SECRET: optionalText,
  RAZORPAY_KEY_ID: optionalText,
  RAZORPAY_KEY_SECRET: optionalText,
  RAZORPAY_WEBHOOK_SECRET: optionalText,
  PAYOUT_MODE: z.enum(["route", "manual"]).default("manual"),
  RESEND_API_KEY: optionalText,
  EMAIL_FROM: optionalText,
  CRON_SECRET: optionalText,
  ADMIN_USER_IDS: z.string().default(""),
});

export type ServerEnvironment = Omit<z.infer<typeof environmentSchema>, "CORS_ORIGINS" | "ADMIN_USER_IDS"> & {
  CORS_ORIGINS: string[];
  ADMIN_USER_IDS: string[];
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
  "CLERK_SECRET_KEY",
  "CLERK_PUBLISHABLE_KEY",
  "CLERK_WEBHOOK_SECRET",
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET",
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

const corsOrigins = raw.CORS_ORIGINS.split(",").map((origin) => origin.trim()).filter(Boolean);
if (raw.NODE_ENV === "production" && corsOrigins.includes("*")) {
  missingProduction.push("CORS_ORIGINS (wildcard is forbidden in production)");
}
if (raw.NODE_ENV === "production" && corsOrigins.length === 0) {
  missingProduction.push("CORS_ORIGINS");
}

if (missingProduction.length) {
  throw new Error(`Missing or invalid production environment variables:\n- ${missingProduction.join("\n- ")}`);
}

export const env: ServerEnvironment = {
  ...raw,
  CORS_ORIGINS: corsOrigins,
  ADMIN_USER_IDS: raw.ADMIN_USER_IDS.split(",").map((id) => id.trim()).filter(Boolean),
};

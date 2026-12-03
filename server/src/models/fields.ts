import { isIP } from "node:net";
import { MAX_AGREED_PAISE, MAX_DERIVED_PAISE } from "../../../src/domain/money.js";

export function paiseField(maximum = MAX_AGREED_PAISE, required = true) {
  return {
    type: Number,
    required,
    min: 0,
    max: maximum,
    validate: {
      validator: (amount: number) => Number.isInteger(amount),
      message: "Money values must be integer paise within the allowed limit.",
    },
  };
}

export const agreedPaiseField = paiseField(MAX_AGREED_PAISE);
export const derivedPaiseField = paiseField(MAX_DERIVED_PAISE);

export function safeWebsiteUrl(value: string): boolean {
  if (!value) return true;
  if (value.length > 200) return false;
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    const ipAddress = hostname.replace(/^\[|\]$/g, "");
    return url.protocol === "https:"
      && !url.username
      && !url.password
      && isIP(ipAddress) === 0
      && hostname !== "localhost"
      && !hostname.endsWith(".localhost")
      && !hostname.endsWith(".local")
      && !hostname.endsWith(".internal")
      && !hostname.endsWith(".test")
      && !hostname.endsWith(".invalid")
      && !hostname.endsWith(".example");
  } catch {
    return false;
  }
}

export function allowedSocialUrl(value: string, hosts: readonly string[]): boolean {
  if (!value) return true;
  if (value.length > 200) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && !url.username
      && !url.password
      && hosts.includes(url.hostname.toLowerCase().replace(/\.$/, ""));
  } catch {
    return false;
  }
}

export function isSmallJsonObject(value: unknown, maximumBytes = 4_000): boolean {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === "string" && Buffer.byteLength(serialized, "utf8") <= maximumBytes;
  } catch {
    return false;
  }
}

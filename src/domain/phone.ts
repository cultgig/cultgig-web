import { DomainError } from "./errors";

const E164 = /^\+[1-9]\d{7,14}$/;

/** E.164, allowing the spaces, brackets and dashes people type. Empty removes the number. */
export function normaliseContactPhone(value: string | undefined): string {
  const compact = (value ?? "").replace(/[\s()-]/g, "");
  if (compact && !E164.test(compact)) {
    throw new DomainError("invalid_input", "Include the country code, like +91 98765 43210.");
  }
  return compact;
}

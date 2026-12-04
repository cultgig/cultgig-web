/**
 * Detects contact details in free text. Contact details stay private until a booking is
 * confirmed. This is a heuristic: it stops the usual ways of sharing a number, address or link,
 * not every possible disguise.
 */

export type ContactDetailKind = "phone" | "email" | "link" | "upi" | "handle";

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

const PATTERNS: Record<ContactDetailKind, RegExp[]> = {
  phone: [
    // Indian mobile numbers, with an optional +91 / 0 prefix and spacing or punctuation.
    /(?<!\d)(?:\+?91[\s.-]{0,2}|0)?[6-9](?:[\s.()_-]{0,2}\d){9}(?!\d)/,
    // Anything written in international form.
    /\+\s?\d(?:[\s.()_-]{0,2}\d){7,13}/,
    // Landlines with an STD code.
    /(?<!\d)0\d{2,4}[\s-]\d{6,8}(?!\d)/,
  ],
  email: [
    /[a-z0-9._%+-]+\s?@\s?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/i,
    // "name at gmail dot com", "name (at) gmail.com"
    /[a-z0-9._-]+\s*[([{]?\s*(?:\bat\b|@)\s*[)\]}]?\s*(?:gmail|yahoo|outlook|hotmail|icloud|protonmail|rediffmail)\s*(?:\.|[([{]?\s*\bdot\b\s*[)\]}]?)\s*(?:com|co|in)\b/i,
  ],
  link: [
    /\bhttps?:\/\/\S+/i,
    /\bwww\.[a-z0-9-]+\.[a-z]{2,}/i,
    // Bare domains. Case-sensitive endings so "there.In May" isn't read as a link.
    /\b[A-Za-z0-9-]{2,}\.(?:com|COM|in|IN|net|org|io|co|me|ly|be)\b/,
    /\b[a-z0-9-]{2,}\s*[([{]?\s*\bdot\b\s*[)\]}]?\s*com\b/i,
  ],
  upi: [/[a-z0-9._-]{2,}@(?:ok[a-z]+|ybl|ibl|axl|paytm|upi|apl)\b/i],
  handle: [/(?<![a-z0-9._%+-])@[a-z_][a-z0-9_.]{2,}/i],
};

/** Folds look-alike characters and spelled-out digits so simple disguises still match. */
function normalise(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966));
}

function spelledDigits(text: string): string {
  return text.replace(new RegExp(`\\b(${NUMBER_WORDS.join("|")})\\b`, "gi"), (word) => String(NUMBER_WORDS.indexOf(word.toLowerCase())));
}

export function findContactDetails(text: string): ContactDetailKind[] {
  const clean = normalise(text);
  const digits = spelledDigits(clean);
  return (Object.keys(PATTERNS) as ContactDetailKind[]).filter((kind) =>
    PATTERNS[kind].some((pattern) => pattern.test(kind === "phone" ? digits : clean)),
  );
}

export function maskPreBookingMessage(text: string): {
  body: string;
  masked: boolean;
  reasons: ContactDetailKind[];
} {
  const body = text.normalize("NFKC").replace(/\u0000/g, "").trim();
  const reasons = findContactDetails(body);
  return reasons.length
    ? { body: "[Contact details hidden until booking confirmation]", masked: true, reasons }
    : { body, masked: false, reasons: [] };
}

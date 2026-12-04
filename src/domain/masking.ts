export type ContactDetailKind = "phone" | "email" | "link" | "upi" | "handle";
export type ChatMaskFlag = "phone" | "email" | "url" | "social" | "upi" | "payment_diversion";

export const CHAT_MASK_STRIKE_LIMIT = 5;
export const CHAT_MASK_REPLACEMENT = "••••";

const DIGIT_WORDS: Record<string, string> = {
  zero: "0", oh: "0", o: "0",
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6",
  seven: "7", eight: "8", nine: "9",
  shunya: "0", shoonya: "0", ek: "1", do: "2", teen: "3", tin: "3",
  char: "4", chaar: "4", paanch: "5", panch: "5", chhe: "6", che: "6",
  saat: "7", sat: "7", aath: "8", ath: "8", nau: "9",
};

const CONTACT_PHONE = /(?<!\d)(?:(?:\+?91|0091)[\s()._-]*|0)?[6-9](?:[\s()._-]*\d){9}(?!\d)/;
const CONTACT_PHONE_GLOBAL = new RegExp(CONTACT_PHONE.source, "g");
const EMAIL = /\b[a-z0-9._%+-]+\s*@\s*[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/i;
const OBFUSCATED_EMAIL = /\b([a-z0-9._%+-]+)\s+at\s+[a-z0-9-]+(?:\s+dot\s+[a-z0-9-]+)+\b/gi;
const EMAIL_PREFIX_STOPWORDS = new Set(["call", "contact", "find", "follow", "he", "here", "it", "look", "me", "message", "on", "open", "our", "page", "reach", "see", "she", "that", "the", "they", "there", "this", "to", "visit", "watch", "we", "you"]);
const URL = /\b(?:https?:\/\/|www\.)[^\s<>{}]+|(?<![@\w.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}\b/i;
const DOTTED_DOMAIN = /\b[a-z0-9][a-z0-9-]{1,}\s+(?:dot|\.)\s*[a-z]{2,63}\b/i;
const HANDLE = /(?<![\w.+-])@[a-z][a-z0-9_.-]{1,30}\b/i;
const SOCIAL_HINT = /(?:\b(?:dm|message|text|call|contact|reach|find|ping|chat)\b[^.!?\n]{0,40}\b(?:insta(?:gram)?|ig|whats\s?app|wa\.me|telegram|t\.me)\b|\b(?:insta(?:gram)?|ig|whats\s?app|wa\.me|telegram|t\.me)\b[^.!?\n]{0,40}\b(?:me|id|handle|number|@)\b)/i;
const UPI = /\b[a-z0-9][a-z0-9._-]{1,}@(?!gmail\b|yahoo\b|outlook\b|hotmail\b|icloud\b|protonmail\b)[a-z][a-z0-9-]{1,}\b(?!\.[a-z])/i;
const PAYMENT_DIVERSION = /\b(?:pay\s+me\s+(?:directly|outside(?:\s+the\s+app)?|personally)|gpay|google\s*pay|phonepe|paytm|cash(?!\s+(?:prize|award|competition|contest))|outside\s+(?:of\s+)?the\s+app|take\s+(?:the\s+)?payment\s+off(?:line)?|pay\s+outside\s+cultgig)\b/i;

function normalizedText(text: string): string {
  return text.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\u0000/g, "");
}

function digitsWithSpelledNumbers(text: string): string {
  const words = Object.keys(DIGIT_WORDS).join("|");
  return text
    .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x0966))
    .replace(new RegExp(`(?<![a-z])(${words})(?![a-z])`, "gi"), (word) => DIGIT_WORDS[word.toLowerCase()] ?? word);
}

function detectedFlags(text: string): ChatMaskFlag[] {
  const clean = normalizedText(text);
  const obfuscatedEmails = [...clean.matchAll(OBFUSCATED_EMAIL)];
  const hasObfuscatedEmail = obfuscatedEmails.some((match) => !EMAIL_PREFIX_STOPWORDS.has((match[1] ?? "").toLowerCase()));
  const withoutEmails = clean
    .replace(new RegExp(EMAIL.source, "gi"), " ")
    .replace(OBFUSCATED_EMAIL, (match, username: string) =>
      EMAIL_PREFIX_STOPWORDS.has(username.toLowerCase()) ? match : " ",
    );
  const digits = digitsWithSpelledNumbers(clean);
  const flags: ChatMaskFlag[] = [];
  const hasPhone = [...digits.matchAll(CONTACT_PHONE_GLOBAL)].some((match) => {
    const prefix = digits.slice(0, match.index);
    return !/(?:₹|rs\.?|inr)\s*$/i.test(prefix);
  });
  if (hasPhone) flags.push("phone");
  if (EMAIL.test(clean) || hasObfuscatedEmail) flags.push("email");
  if (URL.test(withoutEmails) || DOTTED_DOMAIN.test(withoutEmails)) flags.push("url");
  if (HANDLE.test(clean) || SOCIAL_HINT.test(clean)) flags.push("social");
  if (UPI.test(clean)) flags.push("upi");
  if (PAYMENT_DIVERSION.test(clean)) flags.push("payment_diversion");
  return flags;
}

/** Returns safe text and the reasons that triggered masking; it has no side effects. */
export function maskMessage(
  text: string,
  options: { contactsUnlocked?: boolean } = {},
): { masked: string; flags: ChatMaskFlag[] } {
  const activeFlags = detectedFlags(text).filter((flag) =>
    !options.contactsUnlocked || (flag !== "phone" && flag !== "email"),
  );
  const clean = normalizedText(text).trim();
  return {
    masked: activeFlags.length ? CHAT_MASK_REPLACEMENT : clean,
    flags: activeFlags,
  };
}

/** Legacy inquiry/application check: these categories still trigger the existing policy. */
export type LegacyContactDetailKind = ContactDetailKind;

export function findContactDetails(text: string): ContactDetailKind[] {
  const flags = detectedFlags(text);
  return [
    ...(flags.includes("phone") ? ["phone" as const] : []),
    ...(flags.includes("email") ? ["email" as const] : []),
    ...(flags.includes("url") ? ["link" as const] : []),
    ...(flags.includes("upi") ? ["upi" as const] : []),
    ...(flags.includes("social") ? ["handle" as const] : []),
  ];
}

/** Inquiry messages retain their existing explanatory placeholder; chat uses `maskMessage`. */
export function maskPreBookingMessage(text: string): {
  body: string;
  masked: boolean;
  reasons: ContactDetailKind[];
} {
  const body = normalizedText(text).trim();
  const reasons = findContactDetails(body);
  return reasons.length
    ? { body: "[Contact details hidden until booking confirmation]", masked: true, reasons }
    : { body, masked: false, reasons: [] };
}

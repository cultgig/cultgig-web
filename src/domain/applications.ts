/** Rules for applying to a gig. Shared by the API, the demo backend and the apply sheet. */
import { DomainError } from "./errors";
import { findContactDetails } from "./masking";
import { MAX_AGREED_PAISE } from "./money";

export const COVER_NOTE_MIN = 20;
export const COVER_NOTE_MAX = 800;
export const MIN_QUOTE_PAISE = 100_00;
export const DAILY_APPLICATION_LIMIT = 15;
export const NEW_ACCOUNT_APPLICATION_LIMIT = 5;
export const NEW_ACCOUNT_HOURS = 24;
/** The same note may go to this many gigs in 24 hours; the next one is refused and flagged. */
export const IDENTICAL_NOTE_LIMIT = 3;
export const IDENTICAL_NOTE_MESSAGE = "You've sent this same note to several gigs. Write a note about this gig to apply.";

export function dailyApplicationLimit(accountCreatedAt: Date, now: Date): number {
  const isNew = now.valueOf() - accountCreatedAt.valueOf() < NEW_ACCOUNT_HOURS * 3_600_000;
  return isNew ? NEW_ACCOUNT_APPLICATION_LIMIT : DAILY_APPLICATION_LIMIT;
}

/** Letters, vowel signs and digits only, so a changed full stop doesn't make a "new" note. */
export function normaliseCoverNote(note: string): string {
  return note.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
}

export const CONTACT_IN_NOTE_MESSAGE = "Please keep contact details out of your note — they unlock after the booking is confirmed";
export const DUPLICATE_APPLICATION_MESSAGE = "You've already applied to this gig. Check My applications for its status.";

export function coverNoteProblem(note: string): string | null {
  const text = note.trim();
  if (text.length < COVER_NOTE_MIN) return `Write at least ${COVER_NOTE_MIN} characters about why you're a fit.`;
  if (text.length > COVER_NOTE_MAX) return `Keep your note within ${COVER_NOTE_MAX} characters.`;
  if (findContactDetails(text).length) return CONTACT_IN_NOTE_MESSAGE;
  return null;
}

export function quoteProblem(quotePaise: number): string | null {
  if (!Number.isInteger(quotePaise) || quotePaise < MIN_QUOTE_PAISE || quotePaise > MAX_AGREED_PAISE) {
    return "Enter a quote from ₹100 to ₹1 crore.";
  }
  return null;
}

export function assertApplicationDraft(draft: { coverNote: string; quotePaise: number }): void {
  const problem = coverNoteProblem(draft.coverNote) ?? quoteProblem(draft.quotePaise);
  if (problem) throw new DomainError("invalid_input", problem);
}

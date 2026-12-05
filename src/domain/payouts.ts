import { DomainError } from "./errors";
import { PAYOUT_HOLD_HOURS } from "./timers";

export type PayoutMode = "route" | "manual";

export const PAYOUT_STATUSES = ["held", "releasable", "released", "pending_manual", "paid", "failed", "reversed"] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

/** Where an artist's Razorpay Route linked account stands. */
export const LINKED_ACCOUNT_STATUSES = ["created", "needs_clarification", "activated", "rejected"] as const;
export type LinkedAccountStatus = (typeof LINKED_ACCOUNT_STATUSES)[number];

export function payoutReleaseAt(completedAt: Date): Date {
  return new Date(completedAt.valueOf() + PAYOUT_HOLD_HOURS * 60 * 60 * 1_000);
}

/** Money is releasable only after completion, the hold period, and with no open dispute. */
export function isPayoutReleaseDue(input: { completedAt: Date | null; disputeOpen: boolean; now: Date }): boolean {
  if (!input.completedAt || input.disputeOpen) return false;
  return input.now.valueOf() >= payoutReleaseAt(input.completedAt).valueOf();
}

export const PAYOUT_STATUS_LABELS: Record<PayoutStatus, string> = {
  held: "Held until completion",
  releasable: "Releasable",
  released: "Processing",
  pending_manual: "Processing",
  paid: "Paid out",
  failed: "Needs attention",
  reversed: "Reversed",
};

/** The groups the earnings page counts and filters by. */
export const EARNINGS_GROUPS = ["held", "processing", "paid", "reversed"] as const;
export type EarningsGroup = (typeof EARNINGS_GROUPS)[number];

export const EARNINGS_GROUP_STATUSES: Record<EarningsGroup, readonly PayoutStatus[]> = {
  held: ["held"],
  processing: ["releasable", "released", "pending_manual", "failed"],
  paid: ["paid"],
  reversed: ["reversed"],
};

export interface EarningsSummary {
  /** Bookings paid for this month (IST), whatever stage the payout is at. */
  thisMonthPaise: number;
  heldPaise: number;
  processingPaise: number;
  paidPaise: number;
  lifetimePaise: number;
}

/** Reversed money never counts: the artist is not getting it. */
export function summariseEarnings(rows: { status: PayoutStatus; thisMonth: boolean; amountPaise: number }[]): EarningsSummary {
  const summary: EarningsSummary = { thisMonthPaise: 0, heldPaise: 0, processingPaise: 0, paidPaise: 0, lifetimePaise: 0 };
  for (const row of rows) {
    if (row.status === "reversed") continue;
    summary.lifetimePaise += row.amountPaise;
    if (row.thisMonth) summary.thisMonthPaise += row.amountPaise;
    if (row.status === "held") summary.heldPaise += row.amountPaise;
    else if (row.status === "paid") summary.paidPaise += row.amountPaise;
    else summary.processingPaise += row.amountPaise;
  }
  return summary;
}

/** Midnight IST on the first of the month `now` falls in. */
export function istMonthStart(now: Date): Date {
  const offset = 5.5 * 60 * 60 * 1_000;
  const ist = new Date(now.valueOf() + offset);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - offset);
}

export type PayoutMethodInput =
  | { kind: "upi"; upiId: string }
  | { kind: "bank"; accountHolder: string; accountNumber: string; ifsc: string };

const UPI_ID = /^[a-z0-9._-]{2,64}@[a-z][a-z0-9.-]{1,63}$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_NUMBER = /^\d{9,18}$/;

/** Tidy and check what the artist typed. Messages never repeat the value. */
export function normalisePayoutMethod(input: PayoutMethodInput): PayoutMethodInput {
  if (input.kind === "upi") {
    const upiId = input.upiId.trim().toLowerCase();
    if (!UPI_ID.test(upiId)) throw new DomainError("invalid_input", "Enter a valid UPI ID, like name@bank.");
    return { kind: "upi", upiId };
  }
  const accountHolder = input.accountHolder.trim().replace(/\s+/g, " ");
  const accountNumber = input.accountNumber.replace(/\s/g, "");
  const ifsc = input.ifsc.trim().toUpperCase();
  if (accountHolder.length < 2 || accountHolder.length > 120) {
    throw new DomainError("invalid_input", "Enter the account holder's name as the bank has it.");
  }
  if (!ACCOUNT_NUMBER.test(accountNumber)) throw new DomainError("invalid_input", "An account number has 9 to 18 digits.");
  if (!IFSC.test(ifsc)) throw new DomainError("invalid_input", "Enter a valid 11-character IFSC code.");
  return { kind: "bank", accountHolder, accountNumber, ifsc };
}

/** The only form of a payout method that goes back to the browser. */
export function maskPayoutMethod(method: PayoutMethodInput): string {
  if (method.kind === "upi") return `••••@${method.upiId.split("@")[1] ?? ""}`;
  return `Bank account ••••${method.accountNumber.slice(-4)}`;
}

/** UPI references are 12 digits, NEFT 16 and RTGS 22 characters; banks vary, so be lenient. */
export function normaliseUtr(value: string): string {
  const utr = value.replace(/\s/g, "").toUpperCase();
  if (!/^[A-Z0-9]{8,35}$/.test(utr)) {
    throw new DomainError("invalid_input", "Enter the UTR from the bank or UPI app (8 to 35 letters and digits).");
  }
  return utr;
}

function csvCell(value: string | number): string {
  let text = String(value);
  // Spreadsheets run cells that start like a formula.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(rows: (string | number)[][]): string {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

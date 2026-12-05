import { PAYOUT_STATUS_LABELS, toCsv } from "@/domain/payouts";
import type { EarningsRow } from "@/services/backend/types";

const rupees = (paise: number): string => (paise / 100).toFixed(2);
const day = (iso: string | null): string => iso ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso)) : "";

export function ledgerCsv(rows: EarningsRow[]): string {
  return toCsv([
    ["Booking", "Event", "Client", "Event date", "Agreed amount (INR)", "Cultgig commission (INR)", "You receive (INR)", "Status", "Client paid on", "Paid out on", "UTR"],
    ...rows.map((row) => [
      row.bookingId,
      row.eventTitle,
      row.clientName,
      row.eventDate,
      rupees(row.agreedPaise),
      rupees(row.commissionPaise),
      rupees(row.receivePaise),
      PAYOUT_STATUS_LABELS[row.status],
      day(row.bookedAt),
      day(row.paidAt),
      row.utr,
    ]),
  ]);
}

export function downloadCsv(filename: string, content: string): void {
  // The BOM makes spreadsheet apps read ₹ and Indian names as UTF-8.
  const url = URL.createObjectURL(new Blob(["﻿", content], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

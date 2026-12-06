import { computeBookingFees } from "@/domain/fees";
import { formatPaise, MAX_AGREED_PAISE } from "@/domain/money";
import { cn } from "@/lib/utils";

/**
 * What the client pays for one offer. The artist's own commission is never part of this: it is the
 * artist's business, and the client sees only their own side of the arithmetic.
 */
export function ClientFeeBox({ amountPaise, className }: { amountPaise: number; className?: string }) {
  if (!Number.isInteger(amountPaise) || amountPaise < 100 || amountPaise > MAX_AGREED_PAISE) return null;
  const fees = computeBookingFees(amountPaise);
  return (
    <p className={cn("rounded-lg bg-surface-low px-3 py-2 type-body-sm text-ink", className)} data-testid="client-fee-box">
      Artist's price {formatPaise(fees.agreedPaise)} · Cultgig service fee {formatPaise(fees.clientFeePaise)} · <strong className="font-semibold">You pay {formatPaise(fees.clientTotalPaise)}</strong>
    </p>
  );
}

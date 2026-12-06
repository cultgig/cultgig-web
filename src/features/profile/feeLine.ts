import { FEES } from "@/domain/fees";
import { formatPaise } from "@/domain/money";

/** The one sentence about the client fee. Its numbers come from the fee settings, never from the screen. */
export function clientFeeLine(): string {
  return `You pay the agreed amount plus a Cultgig service fee of ${Math.round(FEES.clientFeeRate * 100)}% (minimum ${formatPaise(FEES.clientFeeMinPaise)}).`;
}

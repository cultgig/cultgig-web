import { DomainError } from "./errors";
import { MAX_DERIVED_PAISE } from "./money";

// VERIFY current Razorpay pricing.
export const PROCESSOR_FEES = {
  collectionRate: 0.02,
  routeTransferRate: 0.0025,
  gstRate: 0.18,
} as const;

export interface ProcessorCostEstimate {
  collectionFeePaise: number;
  collectionGstPaise: number;
  transferFeePaise: number;
  transferGstPaise: number;
  totalProcessorCostPaise: number;
}

export function estimateProcessorCostPaise(clientTotalPaise: number, artistPayoutPaise: number): ProcessorCostEstimate {
  const amounts = [clientTotalPaise, artistPayoutPaise];
  if (amounts.some((amount) => !Number.isInteger(amount) || amount < 0 || amount > MAX_DERIVED_PAISE)) {
    throw new DomainError("invalid_input", "Processor fee estimates require valid paise amounts.");
  }

  const collectionFeePaise = Math.round(clientTotalPaise * PROCESSOR_FEES.collectionRate);
  const collectionGstPaise = Math.round(collectionFeePaise * PROCESSOR_FEES.gstRate);
  const transferFeePaise = Math.round(artistPayoutPaise * PROCESSOR_FEES.routeTransferRate);
  const transferGstPaise = Math.round(transferFeePaise * PROCESSOR_FEES.gstRate);

  return {
    collectionFeePaise,
    collectionGstPaise,
    transferFeePaise,
    transferGstPaise,
    totalProcessorCostPaise: collectionFeePaise + collectionGstPaise + transferFeePaise + transferGstPaise,
  };
}

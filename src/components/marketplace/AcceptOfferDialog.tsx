import type { ReactNode } from "react";
import { ClientFeeBox } from "@/components/marketplace/ClientFeeBox";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { computeBookingFees } from "@/domain/fees";
import { formatPaise } from "@/domain/money";
import { AWAITING_PAYMENT_HOURS } from "@/domain/timers";
import type { ProposalVersion } from "@/types/marketplace";
import { formatDate } from "@/utils/format";

/** The first line of the cancellation terms, so the question stays short. */
function oneLine(terms: string): string {
  const first = terms.trim().split(/\n|(?<=\.)\s/)[0]?.trim();
  return first || "Cancellation terms are on the booking.";
}

/**
 * The last step before money: the exact total, the date, the cancellation terms in one line and
 * the payment window. Clients land on checkout straight after.
 */
export function AcceptOfferDialog({
  proposal,
  viewerRole,
  trigger,
  onAccept,
}: {
  proposal: ProposalVersion;
  viewerRole: "client" | "artist";
  trigger: ReactNode;
  onAccept: () => void | Promise<unknown>;
}) {
  const total = viewerRole === "client" ? computeBookingFees(proposal.amountPaise).clientTotalPaise : proposal.amountPaise;
  return (
    <ConfirmDialog
      trigger={trigger}
      title={`Accept version ${proposal.version}${viewerRole === "client" ? ` and pay ${formatPaise(total)}` : ` for ${formatPaise(proposal.amountPaise)}`}?`}
      description={
        <>
          <p>
            You're agreeing to exactly this version: {proposal.duration} on <strong>{formatDate(proposal.eventDate)}</strong>.
          </p>
          {viewerRole === "client" && <ClientFeeBox amountPaise={proposal.amountPaise} />}
          <p>Cancellation: {oneLine(proposal.cancellationTerms)}</p>
          <p>
            {viewerRole === "client"
              ? `Payment is due within ${AWAITING_PAYMENT_HOURS} hours. The date is held for you meanwhile, and you'll go straight to checkout.`
              : `The client then has ${AWAITING_PAYMENT_HOURS} hours to pay. The date is held for them meanwhile.`}
          </p>
        </>
      }
      confirmLabel={viewerRole === "client" ? "Accept and go to checkout" : `Accept v${proposal.version}`}
      onConfirm={onAccept}
    />
  );
}

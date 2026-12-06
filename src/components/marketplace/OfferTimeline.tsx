import type { ReactNode } from "react";
import { ProposalCard } from "@/components/messaging/ProposalCard";
import type { ProposalVersion } from "@/types/marketplace";

/**
 * Every version of an offer, newest first: amount, who sent it, note, status and time left. The
 * viewer's own actions appear on the one version they can act on. The same list serves both roles.
 */
export function OfferTimeline({
  proposals,
  viewerId,
  artistUserId,
  actionsFor,
}: {
  proposals: ProposalVersion[];
  viewerId: string;
  artistUserId: string;
  /** What this viewer can do with a version; return nothing for versions that are closed. */
  actionsFor?: (proposal: ProposalVersion) => ReactNode;
}) {
  if (!proposals.length) return null;
  const sorted = [...proposals].sort((a, b) => b.version - a.version);
  return (
    <section aria-label="Offer timeline" className="space-y-2">
      <p className="type-label-sm text-ink-secondary">Offer timeline</p>
      <ol className="space-y-2">
        {sorted.map((proposal) => (
          <li key={proposal.id}>
            <ProposalCard
              proposal={proposal}
              viewerId={viewerId}
              artistUserId={artistUserId}
              previous={proposals.find((candidate) => candidate.version === proposal.version - 1) ?? null}
              actions={actionsFor?.(proposal)}
            />
          </li>
        ))}
      </ol>
    </section>
  );
}

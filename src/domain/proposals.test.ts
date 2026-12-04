import { describe, expect, it } from "vitest";
import {
  createProposal,
  isProposalExpired,
  MAX_PROPOSAL_ROUNDS,
  respondToProposal,
  validateProposalDraft,
  withdrawProposal,
} from "./proposals";
import type { ConversationThread, ProposalVersion } from "../types/marketplace";

const draft = {
  amountPaise: 100_000,
  eventDate: "2099-01-15",
  duration: "Two hours",
  deliverables: "",
  inclusions: [],
  exclusions: [],
  travelNotes: "",
  cancellationTerms: "",
  validUntil: "2099-01-16",
};

function proposal(version: number, patch: Partial<ProposalVersion> = {}): ProposalVersion {
  return {
    ...draft,
    id: `offer-${version}`,
    conversationId: "conversation-1",
    version,
    proposedByUserId: version % 2 ? "artist-user" : "client-user",
    proposedByRole: version % 2 ? "artist" : "client",
    proposedByName: version % 2 ? "Artist" : "Client",
    currency: "INR",
    status: version === 1 ? "pending" : "superseded",
    respondsToProposalId: null,
    createdAt: "2099-01-01T00:00:00.000Z",
    respondedAt: null,
    ...patch,
  };
}

function thread(proposals: ProposalVersion[] = []): ConversationThread {
  return {
    id: "conversation-1",
    isSample: false,
    subject: "Wedding",
    clientUserId: "client-user",
    clientName: "Client",
    artistUserId: "artist-user",
    artistProfileId: "artist-profile",
    artistName: "Artist",
    artistSlug: "artist",
    category: "music-and-bands",
    city: "Mumbai",
    gigId: null,
    applicationId: null,
    inquiry: null,
    bookingId: null,
    messages: [],
    proposals,
    lastReadAt: {},
    createdAt: "2099-01-01T00:00:00.000Z",
    updatedAt: "2099-01-01T00:00:00.000Z",
  };
}

describe("proposal negotiation rules", () => {
  it("accepts only whole-paise offers from ₹1 through ₹1 crore", () => {
    expect(() => validateProposalDraft({ ...draft, amountPaise: 99 }, "2099-01-01")).toThrow();
    expect(() => validateProposalDraft({ ...draft, amountPaise: 100.5 }, "2099-01-01")).toThrow();
    expect(() => validateProposalDraft({ ...draft, amountPaise: 1_000_000_001 }, "2099-01-01")).toThrow();
    expect(() => validateProposalDraft(draft, "2099-01-01")).not.toThrow();
  });

  it("caps negotiations at five append-only versions", () => {
    expect(MAX_PROPOSAL_ROUNDS).toBe(5);
    const offers = Array.from({ length: MAX_PROPOSAL_ROUNDS }, (_, index) =>
      proposal(index + 1, { status: index === MAX_PROPOSAL_ROUNDS - 1 ? "pending" : "superseded" }),
    );
    expect(() => createProposal({
      thread: thread(offers),
      actor: { userId: "client-user", role: "client", name: "Client" },
      draft,
      id: "offer-6",
      now: "2099-01-02T00:00:00.000Z",
      today: "2099-01-02",
    })).toThrow(/limited to 5 versions/i);
    expect(() => withdrawProposal({
      thread: thread(offers),
      actor: { userId: "artist-user", role: "artist", name: "Artist" },
      proposalId: "offer-5",
      now: "2099-01-02T00:00:00.000Z",
    })).toThrow(/final offer can't be withdrawn/i);
  });

  it("rejects own, stale, and expired offers while allowing exact current versions", () => {
    const pending = proposal(2, {
      status: "pending",
      proposedByUserId: "artist-user",
      proposedByRole: "artist",
    });
    const conversation = thread([proposal(1), pending]);
    const client = { userId: "client-user", role: "client" as const, name: "Client" };

    expect(() => respondToProposal({
      thread: conversation,
      actor: { userId: "artist-user", role: "artist", name: "Artist" },
      proposalId: pending.id,
      expectedVersion: pending.version,
      response: "accept",
      now: "2099-01-02T00:00:00.000Z",
      today: "2099-01-02",
    })).toThrow(/own offer/i);
    expect(() => respondToProposal({
      thread: conversation,
      actor: client,
      proposalId: "offer-1",
      expectedVersion: 1,
      response: "accept",
      now: "2099-01-02T00:00:00.000Z",
      today: "2099-01-02",
    })).toThrow(/newer|stale/i);
    expect(() => respondToProposal({
      thread: thread([proposal(1, { status: "pending", validUntil: "2000-01-01" })]),
      actor: client,
      proposalId: "offer-1",
      expectedVersion: 1,
      response: "accept",
      now: "2099-01-02T00:00:00.000Z",
      today: "2099-01-02",
    })).toThrow(/expired/i);
    expect(respondToProposal({
      thread: conversation,
      actor: client,
      proposalId: pending.id,
      expectedVersion: pending.version,
      response: "accept",
      now: "2099-01-02T00:00:00.000Z",
      today: "2099-01-02",
    }).target.status).toBe("accepted");
  });

  it("uses the exact expiry instant when a timestamp is available", () => {
    const expiresAt = new Date("2099-01-02T12:00:00.000Z");
    const offer = proposal(1, { validUntil: expiresAt.toISOString() });
    expect(isProposalExpired(offer, "2099-01-02", new Date(expiresAt.valueOf() - 1))).toBe(false);
    expect(isProposalExpired(offer, "2099-01-02", expiresAt)).toBe(true);
  });
});

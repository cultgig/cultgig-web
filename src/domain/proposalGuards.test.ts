import { describe, expect, it } from "vitest";
import type { ConversationThread, ProposalVersion } from "../types/marketplace";
import { MAX_AGREED_PAISE } from "./money";
import {
  createProposal,
  isProposalExpired,
  MAX_PROPOSAL_ROUNDS,
  negotiationStage,
  participantRole,
  respondToProposal,
  validateProposalDraft,
  withdrawProposal,
  type ProposalDraft,
} from "./proposals";

const artist = { userId: "a", role: "artist" as const, name: "Asha" };
const client = { userId: "c", role: "client" as const, name: "Dev" };
const draft: ProposalDraft = {
  amountPaise: 500_000,
  eventDate: "2026-12-20",
  duration: "2 hours",
  deliverables: "Set",
  inclusions: [" Sound ", ""],
  exclusions: [""],
  travelNotes: "",
  cancellationTerms: "",
  validUntil: "2026-12-10",
};
const today = "2026-12-05";
const now = "2026-12-05T10:00:00Z";
const proposal = (patch: Partial<ProposalVersion> = {}) =>
  ({ ...draft, id: "p1", version: 1, status: "pending", proposedByUserId: "a", ...patch }) as ProposalVersion;
const thread = (proposals: ProposalVersion[] = [], patch: Partial<ConversationThread> = {}) =>
  ({ id: "t", clientUserId: "c", artistUserId: "a", proposals, bookingId: null, ...patch }) as unknown as ConversationThread;

describe("proposal guards", () => {
  it.each([
    [{ amountPaise: 50 }, "at least"],
    [{ amountPaise: MAX_AGREED_PAISE + 1 }, "limit"],
    [{ eventDate: "" }, "event date"],
    [{ duration: " " }, "duration"],
    [{ validUntil: "" }, "how long"],
    [{ validUntil: "2026-12-01" }, "past"],
  ])("refuses the draft %o", (patch, message) => {
    expect(() => validateProposalDraft({ ...draft, ...patch }, today)).toThrow(message);
  });

  it("reads expiry from a date or a time, and ignores nonsense", () => {
    expect(isProposalExpired(proposal({ validUntil: "" }), today)).toBe(false);
    expect(isProposalExpired(proposal({ validUntil: "2026-12-04" }), today)).toBe(true);
    expect(isProposalExpired(proposal({ validUntil: "not a date" }), today)).toBe(false);
    expect(isProposalExpired(proposal({ validUntil: "2026-12-05T09:00:00Z" }), today, new Date(now))).toBe(true);
    expect(isProposalExpired(proposal({ validUntil: "2026-12-04T09:00:00Z" }), today)).toBe(true);
  });

  it("keeps outsiders and wrong roles out", () => {
    expect(participantRole(thread(), "x")).toBeNull();
    expect(() => createProposal({ thread: thread(), actor: { ...artist, role: "client" }, draft, id: "p", now, today })).toThrow("not a participant");
  });

  it("trims list entries and stops after an acceptance, a booking, a pending offer or the last round", () => {
    const { created } = createProposal({ thread: thread(), actor: artist, draft, id: "p", now, today });
    expect([created.inclusions, created.exclusions]).toEqual([["Sound"], []]);
    const make = (value: ConversationThread) => () => createProposal({ thread: value, actor: artist, draft, id: "n", now, today });
    expect(make(thread([proposal({ status: "accepted" })]))).toThrow("already been accepted");
    expect(make(thread([], { bookingId: "b" }))).toThrow("already been accepted");
    expect(make(thread([proposal()]))).toThrow("still awaiting");
    expect(make(thread([proposal({ status: "rejected", version: MAX_PROPOSAL_ROUNDS })]))).toThrow("limited");
  });

  it("refuses stale, own, expired and missing offers", () => {
    const respond = (proposals: ProposalVersion[], patch: Partial<Parameters<typeof respondToProposal>[0]> = {}) => () =>
      respondToProposal({ thread: thread(proposals), actor: client, proposalId: "p1", expectedVersion: 1, response: "accept", now, today, ...patch });
    expect(respond([proposal({ status: "accepted" })])).toThrow("already been accepted");
    expect(respond([])).toThrow("no longer exists");
    expect(respond([proposal()], { expectedVersion: 2 })).toThrow("has changed");
    expect(respond([proposal({ status: "withdrawn" })])).toThrow("can no longer be accepted");
    expect(respond([proposal({ status: "rejected" })], { response: "reject" })).toThrow("can no longer be rejected");
    expect(respond([proposal(), proposal({ id: "p2", version: 2, status: "rejected" })])).toThrow("newer version");
    expect(respond([proposal()], { actor: artist })).toThrow("your own offer");
    expect(respond([proposal({ validUntil: "2026-12-01" })])).toThrow("expired");
    expect(respond([proposal()], { response: "reject" })().target.status).toBe("rejected");
  });

  it("withdraws only your own pending offer, never the final one", () => {
    const withdraw = (value: ProposalVersion[], actor = artist, proposalId = "p1") => () =>
      withdrawProposal({ thread: thread(value), actor, proposalId, now });
    expect(withdraw([proposal()], artist, "nope")).toThrow("no longer exists");
    expect(() => withdrawProposal({ thread: thread([proposal()]), actor: client, proposalId: "p1", now })).toThrow("Only the person");
    expect(withdraw([proposal({ status: "rejected" })])).toThrow("can't be withdrawn");
    expect(withdraw([proposal({ version: MAX_PROPOSAL_ROUNDS })])).toThrow("final offer");
    expect(withdraw([proposal()])().target.status).toBe("withdrawn");
  });

  it("names the stage of a negotiation", () => {
    expect(negotiationStage(thread())).toBe("inquiry");
    expect(negotiationStage(thread([proposal()]))).toBe("proposal_received");
    expect(negotiationStage(thread([proposal(), proposal({ id: "p2", version: 2 })]))).toBe("negotiating");
    expect(negotiationStage(thread([proposal({ status: "accepted" })]))).toBe("offer_accepted");
  });
});

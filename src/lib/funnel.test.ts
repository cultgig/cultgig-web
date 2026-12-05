import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Backend, MarketplaceSnapshot } from "@/services/backend/types";

const sdk = vi.hoisted(() => ({
  __loaded: false,
  init: vi.fn(),
  opt_in_capturing: vi.fn(),
  opt_out_capturing: vi.fn(),
  capture: vi.fn(),
  identify: vi.fn(),
  get_property: vi.fn(),
  reset: vi.fn(),
  captureException: vi.fn(),
}));
vi.mock("posthog-js", () => ({ default: sdk }));
vi.mock("posthog-js/dist/exception-autocapture", () => ({}));

/** Everything a form or record might hand over, none of which may leave. */
const PII = {
  name: "Asha Verma",
  displayName: "Asha Verma",
  email: "asha.verma@example.com",
  phone: "+91 98765 43210",
  message: "Call me about the wedding",
  coverNote: "I live near MG Road",
  body: "My UPI is asha@okaxis",
  title: "Asha's sangeet set",
};

const succeed = () => vi.fn(async () => ({ published: true }));
const market = Object.fromEntries([
  "addRole", "saveOnboardingStep", "completeOnboarding", "publishProfile", "addPortfolioItem", "createService",
  "getGig", "applyToGig", "sendProposal", "respondToInquiry", "respondToProposal", "savePayoutMethod", "startPayoutSetup",
].map((name) => [name, succeed()]));

async function load(consent: "accepted" | "rejected" = "accepted") {
  localStorage.setItem("cultgig.analytics-consent", consent);
  const posthog = await import("./posthog");
  await posthog.initPostHog();
  const funnel = await import("./funnel");
  const backend = funnel.withAnalytics({ market } as unknown as Backend).market as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  return { posthog, funnel, backend };
}

const viewer = {
  id: "user_1",
  roles: ["artist"],
  activeRole: "artist",
  createdAt: new Date().toISOString(),
  email: PII.email,
  displayName: PII.name,
} as unknown as NonNullable<MarketplaceSnapshot["viewer"]>;

const note = (id: string, milestone: string, path = "/artist/reviews") =>
  ({ id, milestone, path, title: PII.title, detail: PII.message, createdAt: new Date().toISOString() }) as unknown as MarketplaceSnapshot["notifications"][number];

describe("artist funnel analytics", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    vi.stubEnv("VITE_POSTHOG_KEY", "phc-test-key");
    vi.stubGlobal("window", { location: { hostname: "cultgig.example", origin: "https://cultgig.example" }, localStorage, sessionStorage });
  });

  it("sends exactly these events and properties, with no personal data", async () => {
    const { posthog, funnel, backend } = await load();
    funnel.markSignupStarted();
    funnel.trackViewerMilestones(viewer, [
      note("n1", "booking_confirmed", "/bookings/b1"),
      note("n2", "payout_received"),
      note("n3", "review_received"),
    ], [{ id: "b1", artistUserId: "user_1" }] as never);
    await backend.addRole!("artist", PII);
    await backend.saveOnboardingStep!(3, PII);
    await backend.completeOnboarding!();
    await backend.addPortfolioItem!({ kind: "image", ...PII });
    await backend.createService!(PII);
    await backend.getGig!("gig_1");
    await backend.applyToGig!(PII);
    await backend.sendProposal!("conversation_1", PII);
    await backend.respondToInquiry!({ kind: "send_offer", ...PII });
    await backend.respondToProposal!("conversation_1", "proposal_1", 1, "accept");
    await backend.savePayoutMethod!({ kind: "upi", vpa: "asha@okaxis", ...PII });
    posthog.identifyPostHogUser("user_1");

    expect(sdk.capture.mock.calls).toMatchSnapshot();
    const sent = JSON.stringify([sdk.capture.mock.calls, sdk.identify.mock.calls]);
    for (const value of [...Object.values(PII), "okaxis", "Asha"]) expect(sent).not.toContain(value);
    expect(sdk.identify).toHaveBeenCalledWith("user_1");
  });

  it("sends nothing without consent", async () => {
    const { funnel, backend } = await load("rejected");
    funnel.markSignupStarted();
    await backend.createService!({});
    funnel.trackViewerMilestones(viewer, [note("n1", "review_received")]);
    expect(sdk.capture).not.toHaveBeenCalled();
  });

  it("counts a milestone once, and not a booking the artist only paid for as a client", async () => {
    const { funnel } = await load();
    const notes = [note("n1", "review_received"), note("n2", "booking_confirmed", "/bookings/theirs")];
    funnel.trackViewerMilestones(viewer, notes, [{ id: "theirs", artistUserId: "someone_else" }] as never);
    funnel.trackViewerMilestones(viewer, notes, []);
    expect(sdk.capture.mock.calls.map(([name]) => name)).toEqual(["review_received"]);
  });

  it("reports nothing for an action that failed", async () => {
    const { backend } = await load();
    market.createService!.mockRejectedValueOnce(new Error("no"));
    await expect(backend.createService!({})).rejects.toThrow("no");
    expect(sdk.capture).not.toHaveBeenCalled();
  });

  it("strips personal data and queries from exceptions and page addresses on the way out", async () => {
    const { posthog } = await load();
    const event = posthog.scrubEvent({
      uuid: "u",
      event: "$exception",
      properties: {
        $current_url: "https://cultgig.example/search?q=Asha+Verma",
        $exception_list: [{ value: `Could not email ${PII.email} or call ${PII.phone}` }],
        requestId: "5eb9cdd8-c276-4616-85a6-bb88b31102bf",
      },
    });
    expect(event?.properties).toEqual({
      $current_url: "https://cultgig.example/search",
      $exception_list: [{ value: "Could not email [email] or call [phone]" }],
      requestId: "5eb9cdd8-c276-4616-85a6-bb88b31102bf",
    });
    expect(sdk.init).toHaveBeenCalledWith("phc-test-key", expect.objectContaining({ autocapture: false, disable_session_recording: true }));
  });
});

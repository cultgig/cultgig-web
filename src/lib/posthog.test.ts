import { beforeEach, describe, expect, it, vi } from "vitest";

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

describe("PostHog consent", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.clear();
    vi.stubEnv("VITE_POSTHOG_KEY", "phc-test-key");
    vi.stubGlobal("window", {
      location: { hostname: "cultgig.example" },
      localStorage,
    });
  });

  it("initializes opted out when no explicit analytics consent exists", async () => {
    const { initPostHog } = await import("./posthog");
    await initPostHog();

    expect(sdk.init).toHaveBeenCalledWith("phc-test-key", expect.objectContaining({
      opt_out_capturing_by_default: true,
    }));
    expect(sdk.opt_out_capturing).toHaveBeenCalledOnce();
    expect(sdk.opt_in_capturing).not.toHaveBeenCalled();
  });

  it("opts in only when the locally stored choice is accepted", async () => {
    localStorage.setItem("cultgig.analytics-consent", "accepted");
    const { initPostHog } = await import("./posthog");
    await initPostHog();

    expect(sdk.opt_in_capturing).toHaveBeenCalledOnce();
    expect(sdk.opt_out_capturing).not.toHaveBeenCalled();
  });
});

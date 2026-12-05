import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const exceptions = vi.hoisted(() => vi.fn());
vi.mock("@/lib/posthog", () => ({
  capturePostHogException: exceptions,
  identifyPostHogUser: vi.fn(),
  resetPostHogUser: vi.fn(),
  trackEvent: vi.fn(),
}));

const { serviceStatus } = await import("@/lib/serviceStatus");
const { createRpcClient } = await import("@/services/backend/serverClient");
const { ServiceBanners } = await import("./ServiceBanners");
const { MediaUploader } = await import("./MediaUploader");
const { MarketplaceProvider, useMarketplace } = await import("@/state/MarketplaceContext");
const { DomainError } = await import("@/domain/errors");
const { getClerkSessionToken, setClerkSessionHandlers, TOKEN_TIMEOUT_MS } = await import("@/features/auth/sessionToken");

const reply = (body: unknown, status: number) => new Response(JSON.stringify(body), { status });
const client = (fetcher: () => Promise<Response>) => createRpcClient({
  baseUrl: "https://api.example.test",
  fetch: fetcher as typeof fetch,
  getToken: async () => null,
  sleep: async () => {},
});

function Probe() {
  const { viewer, loadError, refresh } = useMarketplace();
  return <button type="button" onClick={() => void refresh()}>{loadError ?? viewer?.displayName ?? "none"}</button>;
}

beforeEach(() => {
  serviceStatus.reset();
  exceptions.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setClerkSessionHandlers(null);
});

describe("when a service is struggling", () => {
  it("flags an unavailable server and reports it with the request id", async () => {
    const fetcher = vi.fn(async () => reply({ ok: false, error: { code: "unavailable", message: "Busy." }, requestId: "req-1" }, 503));
    await expect(client(fetcher)("snapshot", {})).rejects.toMatchObject({ code: "unavailable" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(serviceStatus.get().unavailable).toBe(true);
    expect(exceptions).toHaveBeenCalledWith(expect.any(Error), { requestId: "req-1", action: "snapshot", status: 503, code: "unavailable" });
  });

  it("clears the flag once a request gets through", async () => {
    serviceStatus.reportUnavailable();
    await client(async () => reply({ ok: true, data: 1 }, 200))("me", {});
    expect(serviceStatus.get().unavailable).toBe(false);
  });

  it("does not retry a write, and treats maintenance as planned rather than an error", async () => {
    const fetcher = vi.fn(async () => reply({ ok: false, error: { code: "maintenance", message: "Paused." } }, 503));
    await expect(client(fetcher)("createService", {})).rejects.toMatchObject({ code: "maintenance", message: "Paused." });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(serviceStatus.get()).toMatchObject({ maintenance: true, unavailable: false });
    expect(exceptions).not.toHaveBeenCalled();
  });

  it("keeps the data on screen, shows a retry banner and recovers", async () => {
    const snapshot = vi.fn()
      .mockResolvedValueOnce({ viewer: { id: "u1", displayName: "Loaded", roles: [] }, notifications: [], bookings: [] })
      .mockImplementationOnce(async () => {
        serviceStatus.reportUnavailable();
        throw new DomainError("unavailable", "Busy.");
      })
      .mockImplementationOnce(async () => {
        serviceStatus.reportReachable();
        return { viewer: { id: "u1", displayName: "Back", roles: [] }, notifications: [], bookings: [] };
      });
    const backend = { market: { snapshot, subscribe: () => () => {} } } as never;
    render(<MarketplaceProvider backend={backend}><ServiceBanners /><Probe /></MarketplaceProvider>);

    fireEvent.click(await screen.findByRole("button", { name: "Loaded" }));
    expect(await screen.findByText(/having trouble/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Loaded" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Back" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/having trouble/)).not.toBeInTheDocument());
  });

  it("shows the maintenance banner", () => {
    const backend = { market: { snapshot: () => new Promise(() => {}), subscribe: () => () => {} } } as never;
    render(<MarketplaceProvider backend={backend}><ServiceBanners /></MarketplaceProvider>);
    act(() => serviceStatus.setMaintenance(true));
    expect(screen.getByText(/under maintenance/)).toBeInTheDocument();
  });

  it("disables uploads while they are paused and offers to try again", async () => {
    const backend = { market: { snapshot: () => new Promise(() => {}), subscribe: () => () => {} }, media: { upload: vi.fn() } } as never;
    serviceStatus.pauseUploads();
    render(<MarketplaceProvider backend={backend}><MediaUploader purpose="portfolioImage" onUploaded={() => {}} /></MarketplaceProvider>);
    expect(screen.getByText("Uploads are paused for a moment — add a link instead.")).toBeInTheDocument();
    expect(screen.getByLabelText("Choose portfolio photos")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Try uploads again" }));
    expect(screen.getByLabelText("Choose portfolio photos")).toBeEnabled();
  });

  it("gives up on a token Clerk never returns, so public pages still load", async () => {
    vi.useFakeTimers();
    setClerkSessionHandlers({ getToken: () => new Promise(() => {}), signOut: async () => {} });
    const token = getClerkSessionToken();
    await vi.advanceTimersByTimeAsync(TOKEN_TIMEOUT_MS);
    await expect(token).resolves.toBeNull();
  });
});

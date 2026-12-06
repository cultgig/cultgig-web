import type { PropsWithChildren } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "@/lib/queryClient";
import { usePollQuery } from "./usePollQuery";

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

function setup(refresh: () => Promise<void>, interval: number, enabled = true) {
  const client = createQueryClient();
  const wrapper = ({ children }: PropsWithChildren) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => usePollQuery(["test"], refresh, interval, { enabled }), { wrapper });
}

describe("usePollQuery", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility("visible");
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    setVisibility("visible");
  });

  it("refreshes once per interval, not on mount", async () => {
    const refresh = vi.fn(async () => undefined);
    setup(refresh, 30_000);
    await act(async () => { await vi.advanceTimersByTimeAsync(29_000); });
    expect(refresh).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("pauses while the tab is hidden and resumes when it is shown", async () => {
    const refresh = vi.fn(async () => undefined);
    setup(refresh, 5_000);
    setVisibility("hidden");
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(refresh).not.toHaveBeenCalled();
    setVisibility("visible");
    await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
    expect(refresh.mock.calls.length).toBeGreaterThan(0);
  });

  it("does nothing when disabled", async () => {
    const refresh = vi.fn(async () => undefined);
    setup(refresh, 5_000, false);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("waits twice as long after a failed refresh, then goes back to normal", async () => {
    const refresh = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    setup(refresh, 5_000);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(refresh).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });
    expect(refresh).toHaveBeenCalledTimes(3);
  });
});

import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/config/env", () => ({ appConfig: { mode: "production", apiBaseUrl: "https://api.example.test" } }));

const { useApiWakeup } = await import("./useApiWakeup");
const { serviceStatus } = await import("@/lib/serviceStatus");

describe("waking a sleeping server", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    serviceStatus.reset();
  });

  it("says it is waking after 3 seconds, then settles and picks up maintenance mode", async () => {
    vi.useFakeTimers();
    let awake = false;
    vi.spyOn(window, "fetch").mockImplementation(async () =>
      awake ? new Response(JSON.stringify({ ok: true, maintenance: true })) : new Response("", { status: 503 }));
    const { result } = renderHook(() => useApiWakeup());
    expect(result.current.state).toBe("checking");
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(result.current.state).toBe("waking");
    awake = true;
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(result.current.state).toBe("ready");
    expect(serviceStatus.get().maintenance).toBe(true);
  });
});

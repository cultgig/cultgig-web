import { afterEach, describe, expect, it, vi } from "vitest";

const { createExecution } = vi.hoisted(() => ({
  createExecution: vi.fn(),
}));

vi.mock("appwrite", () => ({
  Client: class {
    setEndpoint() {
      return this;
    }

    setProject() {
      return this;
    }
  },
  Functions: class {
    createExecution = createExecution;
  },
}));

function configureAppwrite() {
  vi.stubEnv("VITE_APPWRITE_ENDPOINT", "https://example.cloud.appwrite.io/v1");
  vi.stubEnv("VITE_APPWRITE_PROJECT_ID", "project-id");
  vi.stubEnv("VITE_APPWRITE_API_FUNCTION_ID", "cultgig-api");
  vi.resetModules();
}

async function loadClient() {
  configureAppwrite();
  return import("./serverClient");
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetModules();
  createExecution.mockReset();
});

describe("callApi", () => {
  it("sends a synchronous JSON execution and returns its data", async () => {
    createExecution.mockResolvedValue({
      responseBody: JSON.stringify({ ok: true, data: { value: 42 } }),
    });
    const { callApi } = await loadClient();

    await expect(callApi<{ value: number }>("getSummary")).resolves.toEqual({ value: 42 });
    expect(createExecution).toHaveBeenCalledWith({
      functionId: "cultgig-api",
      body: JSON.stringify({ action: "getSummary", payload: {} }),
      async: false,
    });
  });

  it("preserves server DomainError codes and messages", async () => {
    createExecution.mockResolvedValue({
      responseBody: JSON.stringify({ ok: false, code: "forbidden", message: "Verify your email first." }),
    });
    const { callApi } = await loadClient();

    await expect(callApi("updateSettings", { profileVisibility: "hidden" })).rejects.toMatchObject({
      name: "DomainError",
      code: "forbidden",
      message: "Verify your email first.",
    });
    expect(createExecution).toHaveBeenCalledTimes(1);
  });

  it("retries a failed read once but never retries a mutation", async () => {
    createExecution
      .mockRejectedValueOnce(new Error("network unavailable"))
      .mockResolvedValueOnce({ responseBody: JSON.stringify({ ok: true, data: ["gig-1"] }) });
    const { callApi } = await loadClient();

    await expect(callApi("publicArtistSearch", { query: "music" })).resolves.toEqual(["gig-1"]);
    expect(createExecution).toHaveBeenCalledTimes(2);

    createExecution.mockReset().mockRejectedValue(new Error("network unavailable"));
    await expect(callApi("sendMessage", { body: "hello" })).rejects.toMatchObject({
      code: "conflict",
      message: "We couldn't reach Cultgig right now. Check your connection and try again.",
    });
    expect(createExecution).toHaveBeenCalledTimes(1);
  });

  it("times out an execution after 15 seconds", async () => {
    vi.useFakeTimers();
    createExecution.mockImplementation(() => new Promise(() => undefined));
    const { callApi } = await loadClient();

    const result = expect(callApi("sendMessage", { body: "hello" })).rejects.toMatchObject({
      code: "conflict",
      message: "We couldn't reach Cultgig right now. Check your connection and try again.",
    });
    await vi.advanceTimersByTimeAsync(14_999);
    expect(createExecution).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await result;
  });
});

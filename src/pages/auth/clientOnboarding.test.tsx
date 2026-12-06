import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { createQueryClient } from "@/lib/queryClient";
import { RouterProvider, useRouter } from "@/lib/router";
import { resolveRoute } from "@/app/routes";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";

type DemoBackend = ReturnType<typeof createDemoBackend>;

function Page() {
  const { pathname, search } = useRouter();
  return (
    <>
      <p data-testid="address">{pathname + search}</p>
      <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>
    </>
  );
}

async function newClient(prepare?: (backend: DemoBackend) => Promise<unknown>, path = "/onboarding/client") {
  window.history.pushState(null, "", path);
  const backend = createDemoBackend({ store: createMemoryStore() });
  await backend.auth.signUp({ email: "new.client@example.com", password: "correct horse", displayName: "Asha Rao", role: "client" });
  await prepare?.(backend);
  render(
    <RouterProvider>
      <MarketplaceProvider backend={backend}>
        <QueryClientProvider client={createQueryClient()}>
          <TooltipProvider>
            <Page />
          </TooltipProvider>
        </QueryClientProvider>
      </MarketplaceProvider>
    </RouterProvider>,
  );
  return backend;
}

const address = () => screen.getByTestId("address").textContent;
const about = { displayName: "Asha Rao", clientType: "individual", city: "Mumbai" };
const step = (backend: DemoBackend, n: number, data: Record<string, unknown>) => backend.market.saveClientOnboarding({ step: n, data }, false);

beforeEach(() => {
  window.scrollTo = () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("client onboarding page", () => {
  it("walks all five steps with the keyboard-friendly option cards and lands on the dashboard", async () => {
    const user = userEvent.setup();
    await newClient();
    expect(await screen.findByRole("heading", { level: 2, name: "Hiring" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /next/i }));

    expect(await screen.findByRole("heading", { level: 2, name: "About you" })).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "A company" }));
    await user.type(screen.getByLabelText(/Organisation name/), "Shaadi Co");
    await user.selectOptions(screen.getByLabelText(/^City/), "Pune");
    await user.click(screen.getByRole("button", { name: /next/i }));

    expect(await screen.findByRole("heading", { level: 2, name: "Quick questions" })).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Wedding" }));
    await user.click(screen.getByRole("button", { name: /next/i }));

    expect(await screen.findByRole("heading", { level: 2, name: "What you need" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /next/i }));

    expect(await screen.findByRole("heading", { level: 2, name: "Terms" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^finish$/i }));
    expect(await screen.findByText(/Accept the Terms, Privacy Policy and Client Agreement/)).toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: /I am 18 or above/ }));
    await user.click(screen.getByRole("button", { name: /^finish$/i }));
    await waitFor(() => expect(address()).toBe("/client/dashboard"));
  });

  it("resumes at the server step, with earlier answers filled in", async () => {
    await newClient(async (backend) => {
      await step(backend, 1, { role: "client" });
      await step(backend, 2, about);
      await step(backend, 3, { quickAnswers: { c5: "monthly" } });
    });
    expect(await screen.findByRole("heading", { level: 2, name: "What you need" })).toBeInTheDocument();
    expect(screen.getByText(/Step 4 of 5/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole("button", { name: /back/i }));
    expect(await screen.findByRole("radio", { name: "About once a month", checked: true })).toBeInTheDocument();
  });

  it("sends a client who already finished straight to the dashboard", async () => {
    await newClient(async (backend) => {
      await step(backend, 1, { role: "client" });
      await step(backend, 2, about);
      await step(backend, 3, { quickAnswers: {} });
      await step(backend, 4, { categories: [] });
      await backend.market.saveClientOnboarding({ step: 5, data: { acceptTerms: true } }, true);
    });
    await waitFor(() => expect(address()).toBe("/client/dashboard"));
  });

  it("stops choosing at 3 categories", async () => {
    const user = userEvent.setup();
    await newClient(async (backend) => {
      await step(backend, 1, { role: "client" });
      await step(backend, 2, about);
      await step(backend, 3, { quickAnswers: {} });
    });
    await screen.findByRole("heading", { level: 2, name: "What you need" });
    const group = screen.getByRole("group", { name: /Which kinds of artists/ });
    const boxes = Array.from(group.querySelectorAll<HTMLInputElement>("input[type=checkbox]"));
    for (const box of boxes.slice(0, 3)) await user.click(box);
    expect(boxes[3]).toBeDisabled();
    expect(screen.getByText("3 of 3 chosen")).toBeInTheDocument();
  });

  it("explains a bad 'Other' city instead of sending it", async () => {
    const user = userEvent.setup();
    await newClient(async (backend) => step(backend, 1, { role: "client" }));
    await screen.findByRole("heading", { level: 2, name: "About you" });
    await user.click(screen.getByRole("radio", { name: "Myself or my family" }));
    await user.selectOptions(screen.getByLabelText(/^City/), CITY_OTHER_VALUE);
    await user.type(screen.getByLabelText(/Your city/), "R2");
    await user.selectOptions(screen.getByLabelText(/^State/), "Gujarat");
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(await screen.findByText(/letters\. No numbers or symbols/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "About you" })).toBeInTheDocument();
  });

  it("autosaves when focus leaves the form and says so politely", async () => {
    const user = userEvent.setup();
    const backend = await newClient(async (b) => step(b, 1, { role: "client" }));
    await screen.findByRole("heading", { level: 2, name: "About you" });
    await user.click(screen.getByRole("radio", { name: "Myself or my family" }));
    await user.selectOptions(screen.getByLabelText(/^City/), "Jaipur");
    fireEvent.blur(screen.getByLabelText(/^City/), { relatedTarget: document.body });
    expect(await screen.findByRole("status")).toHaveTextContent("Saved");
    expect((await backend.market.getClientOnboarding()).answers).toMatchObject({ city: "Jaipur", state: "Rajasthan" });
  });

  it("shows an error with a retry when the progress can't be loaded", async () => {
    window.history.pushState(null, "", "/onboarding/client");
    const backend = createDemoBackend({ store: createMemoryStore() });
    await backend.auth.signUp({ email: "x.client@example.com", password: "correct horse", displayName: "X", role: "client" });
    vi.spyOn(backend.market, "getClientOnboarding").mockRejectedValue(new Error("network"));
    render(
      <RouterProvider>
        <MarketplaceProvider backend={backend}>
          <QueryClientProvider client={createQueryClient()}>
            <TooltipProvider>
              <Page />
            </TooltipProvider>
          </QueryClientProvider>
        </MarketplaceProvider>
      </RouterProvider>,
    );
    expect(await screen.findByText("We couldn't load your setup", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });

  it("Finish later leaves safely and keeps what was saved", async () => {
    const user = userEvent.setup();
    const backend = await newClient();
    await screen.findByRole("heading", { level: 2, name: "Hiring" });
    await user.click(screen.getByRole("button", { name: /finish later/i }));
    await waitFor(() => expect(address()).toBe("/"));
    expect((await backend.market.getClientOnboarding()).completedSteps).toContain(1);
  });
});

const CITY_OTHER_VALUE = "Other";

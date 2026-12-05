import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveRoute } from "@/app/routes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RouterProvider, useRouter } from "@/lib/router";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";

function Page() {
  const { pathname } = useRouter();
  return <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>;
}

async function startOnboarding() {
  window.history.pushState(null, "", "/onboarding/artist");
  const backend = createDemoBackend({ store: createMemoryStore() });
  await backend.auth.signInAsDemoUser!("demo-client-zoe");
  await backend.market.addRole("artist");
  render(
    <RouterProvider>
      <MarketplaceProvider backend={backend}>
        <TooltipProvider>
          <Page />
        </TooltipProvider>
      </MarketplaceProvider>
    </RouterProvider>,
  );
  await screen.findByRole("heading", { name: "Start with your basics" });
}

beforeEach(() => {
  window.scrollTo = () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

describe("onboarding step validation", () => {
  it("keeps Next off and says what is wrong until the basics are filled in", async () => {
    const user = userEvent.setup();
    await startOnboarding();
    const next = screen.getByRole("button", { name: "Next" });
    expect(next).toBeDisabled();

    const city = screen.getByLabelText(/^City/);
    await user.clear(city);
    await user.tab();
    expect(await screen.findByText("Add your city.")).toBeInTheDocument();
    expect(city).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
  });

  it("removes an error as soon as the value is fixed, so nothing moves when Next is pressed", async () => {
    const user = userEvent.setup();
    await startOnboarding();
    const city = screen.getByLabelText(/^City/);
    await user.clear(city);
    await user.tab();
    expect(await screen.findByText("Add your city.")).toBeInTheDocument();

    await user.type(city, "Mumbai");
    expect(city).toHaveFocus();
    expect(screen.queryByText("Add your city.")).not.toBeInTheDocument();
  });
});

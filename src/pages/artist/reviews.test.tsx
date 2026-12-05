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

function Routes() {
  const { pathname } = useRouter();
  return <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>;
}

async function renderAt(path: string, userId: string) {
  window.history.pushState(null, "", path);
  const backend = createDemoBackend({ store: createMemoryStore() });
  await backend.auth.signInAsDemoUser!(userId);
  render(
    <RouterProvider>
      <MarketplaceProvider backend={backend}>
        <TooltipProvider>
          <Routes />
        </TooltipProvider>
      </MarketplaceProvider>
    </RouterProvider>,
  );
  return backend;
}

beforeEach(() => {
  window.scrollTo = () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

afterEach(cleanup);

describe("artist reviews", () => {
  it("lets the artist reply and report, but never delete or hide", async () => {
    await renderAt("/artist/reviews", "demo-artist-meera");
    await userEvent.click(await screen.findByRole("button", { name: "Reply" }));
    await userEvent.type(screen.getByLabelText("Your reply"), "Thank you, Aarav.");
    await userEvent.click(screen.getByRole("button", { name: "Post reply" }));
    expect(await screen.findByRole("button", { name: "Edit reply" })).toBeInTheDocument();
    expect(screen.getByText("Thank you, Aarav.")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Report" }));
    await userEvent.type(screen.getByLabelText("What's wrong with this review?"), "Wrong event date mentioned.");
    await userEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByText(/It stays public while our team checks it/)).toBeInTheDocument();
    expect(screen.getByText("Thank you, Aarav.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /delete|hide|remove/i })).not.toBeInTheDocument();
  });

  it("explains an empty list", async () => {
    await renderAt("/artist/reviews", "demo-artist-rohan");
    expect(await screen.findByText("Your first review appears after your first completed booking")).toBeInTheDocument();
  });
});

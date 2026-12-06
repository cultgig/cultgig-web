import { cleanup, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { RouterProvider, useRouter } from "@/lib/router";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@/lib/queryClient";
import { MarketplaceProvider } from "@/state/MarketplaceContext";
import { resolveRoute } from "./routes";

function Page() {
  const { pathname, search } = useRouter();
  return (
    <>
      <p data-testid="address">{pathname + search}</p>
      <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>
    </>
  );
}

async function visit(path: string, user?: string, prepare?: (backend: ReturnType<typeof createDemoBackend>) => Promise<unknown>) {
  window.history.pushState(null, "", path);
  const backend = createDemoBackend({ store: createMemoryStore() });
  if (user) await backend.auth.signInAsDemoUser!(user);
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
}

const address = () => screen.getByTestId("address").textContent;

beforeEach(() => {
  window.scrollTo = () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

describe("route guards", () => {
  it.each(["/artist/dashboard", "/client/dashboard", "/settings", "/messages", "/onboarding"])(
    "sends a signed-out visitor from %s to sign in, remembering where they were going",
    async (path) => {
      await visit(path);
      await screen.findByText(`/sign-in?redirect=${encodeURIComponent(path)}`);
    },
  );

  it("offers a client the artist role instead of the artist workspace", async () => {
    await visit("/artist/services", "demo-client-zoe");
    expect(await screen.findByRole("heading", { name: "Become an artist" })).toBeInTheDocument();
    // A friendly prompt with a way forward, not an error screen.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Become an artist" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to my client workspace" })).toBeInTheDocument();
  });

  it("sends an artist who hasn't finished setting up to onboarding, then back", async () => {
    await visit("/artist/services", "demo-client-zoe", (backend) => backend.market.addRole("artist"));
    await screen.findByText("/onboarding/artist?next=%2Fartist%2Fservices");
  });

  it("lets a finished artist in", async () => {
    await visit("/artist/services", "demo-artist-rhea");
    expect(await screen.findByRole("heading", { level: 1, name: /services/i })).toBeInTheDocument();
    expect(address()).toBe("/artist/services");
  });
});

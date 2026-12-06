import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { RouterProvider, useRouter } from "@/lib/router";
import { createMemoryStore } from "@/services/storage";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@/lib/queryClient";
import { MarketplaceProvider } from "@/state/MarketplaceContext";
import { TooltipProvider } from "@/components/ui/tooltip";
import { resolveRoute } from "./routes";

function Routes() {
  const { pathname } = useRouter();
  return <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>;
}

async function renderAt(path: string, signInAs?: string) {
  window.history.pushState(null, "", path);
  const backend = createDemoBackend({ store: createMemoryStore(), clock: () => new Date("2026-11-23T10:00:00Z") });
  if (signInAs) await backend.auth.signInAsDemoUser!(signInAs);
  render(
    <RouterProvider>
      <MarketplaceProvider backend={backend}>
        <QueryClientProvider client={createQueryClient()}>
        <TooltipProvider>
          <Routes />
        </TooltipProvider>
        </QueryClientProvider>
      </MarketplaceProvider>
    </RouterProvider>,
  );
}

beforeEach(() => {
  window.scrollTo = () => undefined;
  // jsdom lacks these browser APIs used by Radix primitives.
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

describe("app routes", () => {
  it("renders the homepage with featured demo artists", async () => {
    await renderAt("/");
    expect(await screen.findByRole("heading", { level: 1, name: /Find the talent behind unforgettable moments/ })).toBeInTheDocument();
    expect(await screen.findByText("Rhea Kapoor")).toBeInTheDocument();
  });

  it("shows a helpful empty state when no artist matches", async () => {
    await renderAt("/explore?q=zzzz-no-match");
    expect(await screen.findByText("No artists match these filters")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear all filters" })).toBeInTheDocument();
  });

  it("returns a 404 for unknown routes and unknown artists", async () => {
    await renderAt("/definitely-not-a-page");
    expect(await screen.findByText("We couldn't find that page")).toBeInTheDocument();
  });

  it("shows not-found for an unknown artist profile", async () => {
    await renderAt("/artists/nobody-here");
    expect(await screen.findByText("This artist profile isn't available")).toBeInTheDocument();
  });

  it("redirects signed-out visitors away from workspaces", async () => {
    await renderAt("/client/dashboard");
    await waitFor(() => expect(window.location.pathname).toBe("/sign-in"));
    expect(window.location.search).toContain("redirect=%2Fclient%2Fdashboard");
  });

  it("invites a client without an artist profile to become an artist", async () => {
    await renderAt("/artist/dashboard", "demo-client-zoe");
    expect(await screen.findByRole("heading", { name: "Become an artist" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/artist/dashboard");
  });

  it("no longer serves the old credential screens", async () => {
    for (const path of ["/verify-email", "/forgot-password", "/reset-password"]) {
      document.body.innerHTML = "";
      await renderAt(path);
      expect(await screen.findByText("We couldn't find that page")).toBeInTheDocument();
    }
  });

  it("shows application tabs with counts and an empty state per tab", async () => {
    await renderAt("/artist/applications", "demo-artist-rhea");
    expect(await screen.findByRole("tab", { name: "In negotiation (1)" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Submitted (0)" })).toBeInTheDocument();
    expect(await screen.findByText("Nothing waiting for a reply")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "In negotiation (1)" }));
    expect(await screen.findByRole("link", { name: /Open chat/ })).toHaveAttribute("href", "/messages/conv-zoe-rhea");
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeInTheDocument();
  });

  it("does not show another user's conversation", async () => {
    await renderAt("/messages/conv-zoe-rhea", "demo-client-aarav");
    expect(await screen.findByText("Conversation not found")).toBeInTheDocument();
  });

  it("renders every legal and compliance page", async () => {
    for (const kind of ["terms", "privacy", "grievance", "payments-and-fees", "disputes", "cookies"]) {
      document.body.innerHTML = "";
      await renderAt(`/legal/${kind}`);
      expect(await screen.findByText("Draft — pending legal review")).toBeInTheDocument();
    }
  });

  it("serves the required legal pages publicly at their production URLs", async () => {
    const pages = [
      ["/terms", "Terms & Conditions"],
      ["/privacy", "Privacy Policy"],
      ["/refund-policy", "Refund & Cancellation Policy"],
      ["/client-agreement", "Client Agreement"],
      ["/community-guidelines", "Community Guidelines"],
      ["/artist-agreement", "Artist Agreement"],
      ["/contact", "Contact Cultgig"],
      ["/eligibility", "18+ Eligibility"],
    ] as const;
    for (const [path, title] of pages) {
      document.body.innerHTML = "";
      await renderAt(path);
      expect(await screen.findByRole("heading", { level: 1, name: title })).toBeInTheDocument();
      expect(screen.getByText("Draft — pending legal review")).toBeInTheDocument();
    }
  });
});

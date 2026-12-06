import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { resolveRoute } from "@/app/routes";
import { TooltipProvider } from "@/components/ui/tooltip";
import { createQueryClient } from "@/lib/queryClient";
import { RouterProvider, useRouter } from "@/lib/router";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";

function Routes() {
  const { pathname, search } = useRouter();
  return (
    <>
      <p data-testid="address">{pathname + search}</p>
      <Suspense fallback={<p>loading</p>}>{resolveRoute(pathname).element}</Suspense>
    </>
  );
}

async function renderAt(path: string, user?: string) {
  window.history.pushState(null, "", path);
  const backend = createDemoBackend({ store: createMemoryStore() });
  if (user) await backend.auth.signInAsDemoUser!(user);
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
  return backend;
}

beforeEach(() => {
  window.scrollTo = () => undefined;
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

describe("support form", () => {
  it("asks a signed-out visitor to sign in instead of showing a form", async () => {
    await renderAt("/support");
    expect(await screen.findByRole("heading", { name: "Sign in to send a request" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Message/)).not.toBeInTheDocument();
  });

  it("explains short fields, then sends the request and shows a reference", async () => {
    const user = userEvent.setup();
    const backend = await renderAt("/support", "demo-client-zoe");
    await user.type(await screen.findByLabelText(/Subject/), "Hey");
    await user.type(screen.getByLabelText(/Message/), "Too short");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText(/subject of at least 5/)).toBeInTheDocument();
    expect(screen.getByText(/at least 20 characters/)).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/Subject/));
    await user.type(screen.getByLabelText(/Subject/), "Refund has not arrived");
    await user.clear(screen.getByLabelText(/Message/));
    await user.type(screen.getByLabelText(/Message/), "I cancelled last week and the refund is still missing.");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByRole("heading", { name: "Request received" })).toBeInTheDocument();
    expect((await backend.market.snapshot()).supportTickets).toMatchObject([{ subject: "Refund has not arrived", status: "open" }]);
  });

  it("hides contact details in the message and says so", async () => {
    const user = userEvent.setup();
    const backend = await renderAt("/support", "demo-client-zoe");
    await user.type(await screen.findByLabelText(/Subject/), "Call me back please");
    await user.type(screen.getByLabelText(/Message/), "Ring me on +91 98765 43210 about my booking please.");
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText(/were hidden/)).toBeInTheDocument();
    expect((await backend.market.snapshot()).supportTickets[0]!.masked).toBe(true);
  });

  it("stops at five requests a day with a clear message", async () => {
    const backend = await renderAt("/support", "demo-client-zoe");
    const ticket = { subject: "Refund has not arrived", category: "payment" as const, message: "I cancelled last week and the refund is still missing." };
    for (let n = 0; n < 5; n += 1) await backend.market.createSupportTicket(ticket);
    await expect(backend.market.createSupportTicket(ticket)).rejects.toMatchObject({ code: "rate_limited" });
  });
});

describe("client settings", () => {
  it("saves discovery defaults and the marketing opt-in, which starts off", async () => {
    const user = userEvent.setup();
    const backend = await renderAt("/settings?tab=discovery", "demo-client-zoe");
    await user.selectOptions(await screen.findByLabelText(/Home city/), "Jaipur");
    await user.click(screen.getByRole("checkbox", { name: "Mehendi artists" }));
    await user.click(screen.getByRole("button", { name: "Save defaults" }));
    await waitFor(async () => expect((await backend.market.snapshot()).settings?.discovery).toEqual({ city: "Jaipur", categories: ["mehendi-artists"] }));
    expect((await backend.market.snapshot()).settings?.marketingEmails).toBe(false);
  });

  it("shows the privacy actions together: download, deactivate and delete", async () => {
    await renderAt("/settings?tab=privacy", "demo-client-zoe");
    expect(await screen.findByRole("button", { name: "Download my data" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deactivate my account" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete my account" })).toBeDisabled();
  });

  it("tells the client which booking is in the way of deactivating", async () => {
    const user = userEvent.setup();
    const backend = await renderAt("/settings?tab=privacy", "demo-client-zoe");
    const blocking = (await backend.market.snapshot()).bookings.find((b) => ["awaiting_payment", "confirmed", "in_progress", "completion_pending", "disputed"].includes(b.status));
    expect(blocking, "the demo client has an active booking").toBeTruthy();
    await user.type(await screen.findByLabelText("Type DEACTIVATE to confirm"), "DEACTIVATE");
    await user.click(screen.getByRole("button", { name: "Deactivate my account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(`#${blocking!.id.slice(-6).toUpperCase()}`);
    expect((await backend.market.snapshot()).viewer).not.toBeNull();
  });

  it("opens the client profile and billing pages inside the client workspace", async () => {
    await renderAt("/client/settings/profile", "demo-client-zoe");
    expect(await screen.findByRole("heading", { name: "Client profile" })).toBeInTheDocument();
    cleanup();
    await renderAt("/client/settings/billing", "demo-client-zoe");
    expect(await screen.findByRole("heading", { name: "Billing & payments" })).toBeInTheDocument();
    expect(screen.queryByText(/No payments have been processed/)).not.toBeInTheDocument();
  });
});

describe("support queue in the app", () => {
  it("is not part of the demo, and says so instead of showing an empty table", async () => {
    await renderAt("/admin/support", "demo-client-zoe");
    expect(await screen.findByText(/staff area isn't part of the demo/i, {}, { timeout: 4000 })).toBeInTheDocument();
  });
});

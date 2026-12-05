import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

async function renderAt(path: string) {
  window.history.pushState(null, "", path);
  const backend = createDemoBackend({ store: createMemoryStore() });
  await backend.auth.signInAsDemoUser!("demo-artist-meera");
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

describe("dashboard and settings", () => {
  it("greets the artist and lists what to do next", async () => {
    await renderAt("/artist/dashboard");
    expect(await screen.findByRole("heading", { name: /^Good (morning|afternoon|evening), Meera$/ })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Do this next" })).toBeInTheDocument();
  });

  it("saves a contact phone only with a country code", async () => {
    const backend = await renderAt("/settings");
    const field = await screen.findByLabelText("Phone number");
    await userEvent.clear(field);
    await userEvent.type(field, "98765 43210");
    await userEvent.click(screen.getByRole("button", { name: "Save phone" }));
    expect(screen.getByText(/Include the country code/)).toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, "+91 98765 43210");
    await userEvent.click(screen.getByRole("button", { name: "Save phone" }));
    expect((await backend.market.snapshot()).viewer?.contactPhone).toBe("+919876543210");
  });

  it("deletes the account only after the word is typed", async () => {
    await renderAt("/settings?tab=privacy");
    const remove = await screen.findByRole("button", { name: "Delete my account" });
    expect(screen.getByRole("button", { name: "Download my data" })).toBeInTheDocument();
    expect(remove).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Type DELETE to confirm"), "delete");
    expect(remove).toBeDisabled();
  });

  it("downloads a copy of the account's data", async () => {
    const created: Blob[] = [];
    URL.createObjectURL = (blob) => (created.push(blob as Blob), "blob:data");
    URL.revokeObjectURL = () => undefined;
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await renderAt("/settings?tab=privacy");
    await userEvent.click(await screen.findByRole("button", { name: "Download my data" }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(await created[0]!.text()).toContain("meera@demo.cultgig.local");
    click.mockRestore();
  });

  it("keeps analytics off until switched on, and remembers the choice", async () => {
    localStorage.clear();
    await renderAt("/settings?tab=privacy");
    const toggle = await screen.findByRole("switch", { name: "Share optional usage analytics" });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect(localStorage.getItem("cultgig.analytics-consent")).toBe("accepted");
    await userEvent.click(toggle);
    expect(localStorage.getItem("cultgig.analytics-consent")).toBe("rejected");
  });

  it("deletes the account once DELETE is typed", async () => {
    const backend = await renderAt("/settings?tab=privacy");
    const remove = vi.spyOn(backend.market, "deleteAccount").mockResolvedValue();
    vi.spyOn(backend.auth, "signOut").mockResolvedValue();
    await userEvent.type(await screen.findByLabelText("Type DELETE to confirm"), "DELETE");
    await userEvent.click(screen.getByRole("button", { name: "Delete my account" }));
    await waitFor(() => expect(remove).toHaveBeenCalledOnce());
  });
});

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { createDemoBackend } from "@/services/backend/demoBackend";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";
import { ApplySheet } from "./ApplySheet";

beforeEach(() => {
  // jsdom lacks this browser API used by Radix primitives.
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});

describe("ApplySheet", () => {
  it("counts the note, groups the quote, shows the payout and rejects contact details", async () => {
    const user = userEvent.setup();
    render(
      <MarketplaceProvider backend={createDemoBackend({ store: createMemoryStore() })}>
        <ApplySheet gig={{ id: "gig-1", title: "Sangeet night" }} services={[]} open onOpenChange={() => undefined} onApplied={() => undefined} />
      </MarketplaceProvider>,
    );

    await user.type(screen.getByLabelText(/Cover note/), "Call me on 9876543210 please.");
    expect(screen.getByText("29/800 characters, at least 20")).toBeInTheDocument();
    const quote = screen.getByLabelText(/Your quote/);
    await user.type(quote, "125000");
    expect(screen.getByRole("status")).toHaveTextContent("You receive ₹1,12,500 after Cultgig's 10% commission");
    await user.tab();
    expect(quote).toHaveValue("1,25,000");

    await user.click(screen.getByRole("button", { name: "Send application" }));
    expect(screen.getByText(/Please keep contact details out of your note/)).toBeInTheDocument();
  });
});

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationThread } from "@/types/marketplace";
import { ProposalComposer } from "./ProposalComposer";

function show(inquiry: Record<string, unknown> | null = null) {
  const onSubmit = vi.fn(async () => true);
  const onOpenChange = vi.fn();
  render(<ProposalComposer open onOpenChange={onOpenChange} thread={{ id: "t", inquiry } as unknown as ConversationThread} basis={null} onSubmit={onSubmit} />);
  return { onSubmit, onOpenChange };
}

beforeEach(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(cleanup);

describe("offer composer", () => {
  it("won't send without an amount, date and duration", async () => {
    const { onSubmit } = show();
    await userEvent.click(screen.getByRole("button", { name: "Send offer" }));
    expect(screen.getByText("Enter an amount in rupees.")).toBeInTheDocument();
    expect(screen.getByText("Choose the event date.")).toBeInTheDocument();
    expect(screen.getByText("Add the duration.")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("echoes the amount in rupees and sends it as whole paise", async () => {
    const { onSubmit, onOpenChange } = show({ eventDate: "2030-01-15", duration: "2 hours", estimatedBudgetInr: null });
    await userEvent.type(screen.getByLabelText(/Agreed amount/), "12500.50");
    expect(screen.getByText("₹12,500.50 before Cultgig fees")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Send offer" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      amountPaise: 1_250_050,
      eventDate: "2030-01-15",
      duration: "2 hours",
      validityHours: 72,
    }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

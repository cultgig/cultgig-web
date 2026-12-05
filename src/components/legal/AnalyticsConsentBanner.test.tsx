import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RouterProvider } from "@/lib/router";
import { AnalyticsConsentBanner } from "./AnalyticsConsentBanner";

const save = vi.hoisted(() => vi.fn());
vi.mock("@/lib/posthog", () => ({
  getAnalyticsConsent: () => null,
  saveAnalyticsConsent: save,
}));

describe("AnalyticsConsentBanner", () => {
  beforeEach(() => save.mockClear());

  it("keeps analytics unaccepted until the visitor explicitly opts in", () => {
    render(<RouterProvider><AnalyticsConsentBanner /></RouterProvider>);
    expect(screen.getByRole("region", { name: "Analytics preferences" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Only essential" }));
    expect(save).toHaveBeenCalledWith("rejected");
    expect(screen.queryByRole("region", { name: "Analytics preferences" })).not.toBeInTheDocument();
    expect(save).not.toHaveBeenCalledWith("accepted");
  });

  it("only enables analytics after the explicit accept action", () => {
    render(<RouterProvider><AnalyticsConsentBanner /></RouterProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Accept analytics" }));
    expect(save).toHaveBeenCalledWith("accepted");
  });
});

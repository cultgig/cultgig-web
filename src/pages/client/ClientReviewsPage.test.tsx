import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { Suspense } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveRoute } from "@/app/routes";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { createQueryClient } from "@/lib/queryClient";
import { RouterProvider, useRouter } from "@/lib/router";
import { createDemoBackend } from "@/services/backend/demoBackend";
import type { ClientReviewPage } from "@/services/backend/types";
import { createMemoryStore } from "@/services/storage";
import { MarketplaceProvider } from "@/state/MarketplaceContext";

function Routes() {
  const { pathname } = useRouter();
  return <Suspense fallback={<p>Loading</p>}>{resolveRoute(pathname).element}</Suspense>;
}

async function openReviews(page: ClientReviewPage) {
  window.history.pushState(null, "", "/client/reviews");
  const backend = createDemoBackend({ store: createMemoryStore() });
  await backend.auth.signInAsDemoUser!("demo-client-zoe");
  vi.spyOn(backend.market, "listMyClientReviews").mockResolvedValue(page);
  const report = vi.spyOn(backend.market, "report").mockResolvedValue(undefined);
  render(
    <RouterProvider>
      <MarketplaceProvider backend={backend}>
        <QueryClientProvider client={createQueryClient()}>
          <TooltipProvider>
            <Toaster />
            <Routes />
          </TooltipProvider>
        </QueryClientProvider>
      </MarketplaceProvider>
    </RouterProvider>,
  );
  return { report };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("client reviews", () => {
  it("shows the artist's reply and sends reply reports through the existing report action", async () => {
    const user = userEvent.setup();
    const { report } = await openReviews({
      items: [{
        id: "review-123",
        bookingId: "booking-123",
        artistName: "Rhea Kapoor",
        artistSlug: "rhea-kapoor",
        rating: 5,
        text: "A thoughtful, professional performance.",
        reply: "Thank you for having me!",
        repliedAt: "2026-03-01T10:00:00.000Z",
        createdAt: "2026-02-28T10:00:00.000Z",
      }],
      nextCursor: null,
    });

    expect(await screen.findByText("Thank you for having me!")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Report this reply" }));
    await user.click(screen.getByRole("radio", { name: "Inappropriate or abusive reply" }));
    await user.click(screen.getByRole("button", { name: "Submit report" }));

    await waitFor(() => expect(report).toHaveBeenCalledWith({
      targetType: "review",
      targetId: "review-123",
      reason: "Inappropriate or abusive reply",
      details: "",
    }));
    expect(await screen.findByRole("link", { name: "View artist profile" })).toHaveAttribute("href", "/artists/rhea-kapoor");
  });
});

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { currentLegalConsent, LEGAL_VERSIONS } from "@/domain/legalVersions";
import { RouterProvider } from "@/lib/router";
import { LegalConsentGate } from "./LegalConsentGate";

const state = vi.hoisted(() => ({
  viewer: null as unknown,
  run: vi.fn(),
}));

vi.mock("@/state/MarketplaceContext", () => ({
  useMarketplace: () => ({ viewer: state.viewer, run: state.run }),
  useMarketplaceWritePending: () => false,
}));

describe("LegalConsentGate", () => {
  beforeEach(() => {
    cleanup();
    state.run.mockReset();
    state.viewer = {
      authProvider: "clerk",
      roles: ["artist"],
      onboarding: { artist: "complete" },
      legalConsents: {
        termsVersion: "previous",
        privacyVersion: LEGAL_VERSIONS.privacy,
        artistAgreementVersion: LEGAL_VERSIONS.artistAgreement,
        adultConfirmed: true,
      },
    };
  });

  it("blocks an existing artist with a stale legal version until they re-accept", async () => {
    const acceptTerms = vi.fn().mockResolvedValue(undefined);
    state.run.mockImplementation(async (action: (backend: unknown) => Promise<unknown>) => (
      action({ market: { acceptTerms } })
    ));

    render(<RouterProvider><LegalConsentGate /></RouterProvider>);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Artist Agreement" })).toHaveAttribute("href", "/artist-agreement");

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Accept and continue" }));
    expect(acceptTerms).toHaveBeenCalled();
  });

  it("does not show the blocking modal when all current versions are accepted", () => {
    state.viewer = {
      authProvider: "clerk",
      roles: ["artist"],
      onboarding: { artist: "complete" },
      legalConsents: currentLegalConsent(true),
    };
    render(<RouterProvider><LegalConsentGate /></RouterProvider>);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("requires a completed client to accept a bumped client-agreement version", () => {
    state.viewer = {
      authProvider: "clerk",
      roles: ["client"],
      onboarding: { client: "complete" },
      legalConsents: {
        ...currentLegalConsent(true),
        clientAgreementVersion: "previous",
      },
    };
    render(<RouterProvider><LegalConsentGate /></RouterProvider>);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Client Agreement" })).toHaveAttribute("href", "/client-agreement");
  });
});

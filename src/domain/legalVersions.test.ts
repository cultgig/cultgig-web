import { describe, expect, it } from "vitest";
import { currentLegalConsent, LEGAL_VERSIONS, needsArtistLegalReaccept } from "./legalVersions";

describe("legal consent versions", () => {
  it("requires re-acceptance when any version changes or adulthood was not confirmed", () => {
    expect(needsArtistLegalReaccept(currentLegalConsent(true))).toBe(false);
    expect(needsArtistLegalReaccept({ ...currentLegalConsent(true), termsVersion: "older" })).toBe(true);
    expect(needsArtistLegalReaccept(currentLegalConsent(false))).toBe(true);
  });
});

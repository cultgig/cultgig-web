import { describe, expect, it } from "vitest";
import { isValidArtistSlug, slugifyArtistName } from "./artistSlug";

describe("artist profile slugs", () => {
  it("accepts lowercase slugs within the required length", () => {
    expect(isValidArtistSlug("rhea-kapoor")).toBe(true);
    expect(isValidArtistSlug("ab1")).toBe(true);
    expect(isValidArtistSlug("a".repeat(40))).toBe(true);
  });

  it("rejects malformed, too-short, too-long and reserved slugs", () => {
    for (const slug of ["Abc", "ab", "a".repeat(41), "two words", "admin", "sign-up", "cultgig"]) {
      expect(isValidArtistSlug(slug), slug).toBe(false);
    }
  });

  it("normalizes artist names to lowercase URL-safe slugs", () => {
    expect(slugifyArtistName("  Rhea Kapoor & Co. ")).toBe("rhea-kapoor-co");
  });
});

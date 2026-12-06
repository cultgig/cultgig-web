import { describe, expect, it } from "vitest";
import { CONTACT_IN_NOTE_MESSAGE, COVER_NOTE_MAX, COVER_NOTE_MIN, coverNoteProblem } from "./applications";

describe("coverNoteProblem", () => {
  it("asks for more when the note is too short", () => {
    expect(coverNoteProblem("short")).toContain(`at least ${COVER_NOTE_MIN}`);
  });

  it("asks for less when the note is too long", () => {
    expect(coverNoteProblem("a".repeat(COVER_NOTE_MAX + 1))).toContain(`within ${COVER_NOTE_MAX}`);
  });

  it("keeps contact details out of the note", () => {
    expect(coverNoteProblem("Great fit for this gig, call me on 9876543210 any time.")).toBe(CONTACT_IN_NOTE_MESSAGE);
  });

  it("accepts a clean note", () => {
    expect(coverNoteProblem("I have played weddings in Pune for eight years and love live sets.")).toBeNull();
  });
});

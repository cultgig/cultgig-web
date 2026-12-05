import { describe, expect, it } from "vitest";
import { formatDate, formatRelative } from "../src/utils/format";

describe("dates", () => {
  it("reads as day, month, year and weekday", () => {
    expect(formatDate("2027-03-12")).toBe("12 Mar 2027, Fri");
  });

  it("uses the same format once something is a week old", () => {
    expect(formatRelative("2027-03-12T10:00:00", new Date("2027-04-01T10:00:00"))).toBe("12 Mar 2027, Fri");
  });
});

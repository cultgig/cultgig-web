import { describe, expect, it } from "vitest";
import { matchPath, safeNextPath } from "./router";

describe("router helpers", () => {
  it("matches params and rejects mismatches", () => {
    expect(matchPath("/messages/:id", "/messages/abc")).toEqual({ id: "abc" });
    expect(matchPath("/messages/:id", "/messages/abc/")).toEqual({ id: "abc" });
    expect(matchPath("/messages/:id", "/messages")).toBeNull();
    expect(matchPath("/a/:b", "/a/%E0%A4")).toBeNull();
  });
  it("matches a trailing wildcard for Clerk's sub-steps", () => {
    expect(matchPath("/sign-in/*", "/sign-in")).toEqual({});
    expect(matchPath("/sign-in/*", "/sign-in/factor-one")).toEqual({});
    expect(matchPath("/sign-up/*", "/sign-up/verify-email-address/")).toEqual({});
    expect(matchPath("/sign-in/*", "/sign-inside")).toBeNull();
  });
  it("blocks open redirects in ?next=", () => {
    expect(safeNextPath("/client/dashboard", "/")).toBe("/client/dashboard");
    expect(safeNextPath("https://evil.example", "/")).toBe("/");
    expect(safeNextPath("//evil.example", "/")).toBe("/");
    expect(safeNextPath("/\\evil.example", "/")).toBe("/");
    expect(safeNextPath("/\t/evil.example", "/")).toBe("/");
    expect(safeNextPath(null, "/x")).toBe("/x");
  });
});

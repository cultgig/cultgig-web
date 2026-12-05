import { describe, expect, it } from "vitest";
import { firstWeekChecklist, orderNextActions, type NextAction } from "./dashboard";
import { normaliseContactPhone } from "./phone";

const action = (kind: NextAction["kind"], id: string, dueAt: string | null = null): NextAction =>
  ({ id, kind, title: id, detail: "", actionLabel: "Open", path: "/", dueAt });

describe("next actions", () => {
  it("orders by urgency, then deadline, three of a kind at most", () => {
    const ordered = orderNextActions([
      action("messages", "m"),
      action("offer", "later", "2026-03-02"),
      action("profile", "p"),
      action("offer", "sooner", "2026-03-01"),
      action("offer", "c", "2026-03-03"),
      action("offer", "d", "2026-03-04"),
    ]);
    expect(ordered.map((item) => item.id)).toEqual(["sooner", "later", "c", "p", "m"]);
  });
});

describe("first week checklist", () => {
  const base = { profileCreatedAt: new Date("2026-03-01"), now: new Date("2026-03-03"), published: true, applications: 3, replySpeed: "within_1_hour", medianReplyMinutes: 90 };

  it("holds replies to the time the artist chose", () => {
    expect(firstWeekChecklist(base)?.map((item) => item.done)).toEqual([true, true, false]);
    expect(firstWeekChecklist({ ...base, replySpeed: "same_day" })).toBeNull();
  });

  it("goes away after the first week", () => {
    expect(firstWeekChecklist({ ...base, now: new Date("2026-03-09") })).toBeNull();
  });
});

describe("contact phone", () => {
  it("keeps E.164 only", () => {
    expect(normaliseContactPhone("+91 (98765) 432-10")).toBe("+919876543210");
    expect(normaliseContactPhone("  ")).toBe("");
    for (const bad of ["9876543210", "+0123456789", "+91", "call me"]) {
      expect(() => normaliseContactPhone(bad), bad).toThrow(/country code/);
    }
  });
});

import { describe, expect, it } from "vitest";
import { addCalendarDays } from "./availability";
import { createGigPatchSchema, createGigPublishSchema } from "./gigPosting";

const NOW = new Date("2026-01-01T10:00:00.000Z");
const EVENT_DATE = addCalendarDays("2026-01-01", 2);

describe("gig posting validation", () => {
  it("accepts the exact two-day boundary and strips markup from plain text", () => {
    const parsed = createGigPatchSchema(NOW).safeParse({
      title: "<b>Live band</b>",
      eventDate: EVENT_DATE,
      description: "<p>Music for our family celebration</p>",
      budgetMinPaise: 500_000,
      budgetMaxPaise: 500_000,
    });

    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.title).toBe("Live band");
      expect(parsed.data.description).toBe("Music for our family celebration");
    }
  });

  it("rejects dates under two days away and budget ranges wider than ten times", () => {
    const schema = createGigPatchSchema(NOW);
    expect(schema.safeParse({ eventDate: addCalendarDays("2026-01-01", 1) }).success).toBe(false);
    expect(schema.safeParse({ budgetMinPaise: 500_000, budgetMaxPaise: 5_000_001 }).success).toBe(false);
    expect(schema.safeParse({ budgetMinPaise: 600_000, budgetMaxPaise: 500_000 }).success).toBe(false);
  });

  it("reports all required publish fields through the shared publish schema", () => {
    const result = createGigPublishSchema(NOW).safeParse({
      title: "Short",
      description: "Not enough",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.map((issue) => issue.path[0])).toEqual(expect.arrayContaining([
        "title", "description", "category", "city", "eventDate", "durationHours", "budgetMinPaise",
      ]));
    }
  });
});

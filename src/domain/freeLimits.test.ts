import { describe, expect, it } from "vitest";
import { JOBS_STALE_AFTER_MS, MONGO_FREE_BYTES, quotaWarnings, type QuotaReadings } from "./freeLimits";

const now = new Date("2026-12-05T10:00:00Z");
const healthy: QuotaReadings = {
  databaseDataBytes: 1024,
  emailsToday: 0,
  emailCap: 90,
  mediaCredits: { used: 0, limit: 25 },
  jobsLastRanAt: now,
};
const codes = (patch: Partial<QuotaReadings>) => quotaWarnings({ ...healthy, ...patch }, now).map((item) => item.code);

describe("quota warnings", () => {
  it("says nothing when everything is well inside its limit", () => {
    expect(codes({})).toEqual([]);
  });

  it("warns about the database from 80% of 512 MB", () => {
    expect(codes({ databaseDataBytes: Math.floor(MONGO_FREE_BYTES * 0.8) - 1 })).toEqual([]);
    expect(codes({ databaseDataBytes: Math.ceil(MONGO_FREE_BYTES * 0.8) })).toEqual(["database_size"]);
  });

  it("warns at 80 emails and says in-app only once the app's cap is reached", () => {
    expect(codes({ emailsToday: 79 })).toEqual([]);
    expect(codes({ emailsToday: 80 })).toEqual(["email_near_limit"]);
    expect(codes({ emailsToday: 90 })).toEqual(["email_cap_reached"]);
  });

  it("warns at 20 of 25 Cloudinary credits, assuming 25 when no limit is reported", () => {
    expect(codes({ mediaCredits: { used: 19.9, limit: 25 } })).toEqual([]);
    expect(codes({ mediaCredits: { used: 20, limit: null } })).toEqual(["media_credits"]);
  });

  it("stays quiet about readings that aren't available", () => {
    expect(codes({ databaseDataBytes: null, mediaCredits: null })).toEqual([]);
  });

  it("warns when the jobs are more than 30 minutes old or have never run", () => {
    expect(codes({ jobsLastRanAt: new Date(now.valueOf() - JOBS_STALE_AFTER_MS) })).toEqual([]);
    expect(codes({ jobsLastRanAt: new Date(now.valueOf() - JOBS_STALE_AFTER_MS - 1) })).toEqual(["jobs_stale"]);
    expect(codes({ jobsLastRanAt: null })).toEqual(["jobs_stale"]);
  });
});

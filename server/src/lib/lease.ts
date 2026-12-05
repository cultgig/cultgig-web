import { trusted } from "./db";
import { randomUUID } from "node:crypto";
import { JobLockModel } from "../models/Marketplace";

/** Named leases in MongoDB, so only one process at a time does a piece of work. */

/** Take a named lease. Returns an owner token, or null while someone else holds it. */
export async function acquireLock(name: string, now: Date, until: Date): Promise<string | null> {
  // The unique index on `name` is what makes the upsert exclusive; make sure it exists first.
  await JobLockModel.init();
  const owner = randomUUID();
  try {
    await JobLockModel.updateOne(
      { name, lockedUntil: trusted({ $lte: now }) },
      { $set: { lockedUntil: until, owner } },
      { upsert: true },
    ).exec();
    return owner;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) return null;
    throw error;
  }
}

export async function releaseLock(name: string, owner: string): Promise<void> {
  await JobLockModel.updateOne({ name, owner }, { $set: { lockedUntil: new Date(0), owner: "" } }).exec();
}

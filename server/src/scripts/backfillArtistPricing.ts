import mongoose from "mongoose";
import { trusted } from "../lib/db";
import { env } from "../config/env";
import { ArtistProfileModel } from "../models/Marketplace";
import { recomputeArtistPricing } from "../modules/search/pricing";

/**
 * One-off: fills minServicePricePaise / maxServicePricePaise on profiles that existed before
 * the search feature. Safe to run again. Walks profiles by _id in batches of 100, so it
 * never loads them all and stays well under the free plan's operations-per-second limit.
 *
 *   npm run backfill:pricing          (from server/)
 */
const BATCH = 100;
const PAUSE_MS = 400;

export async function backfillArtistPricing(pause = PAUSE_MS): Promise<number> {
  let lastId: mongoose.Types.ObjectId | null = null;
  let done = 0;
  for (;;) {
    const filter = lastId ? { _id: trusted({ $gt: lastId }) } : {};
    const batch: { _id: mongoose.Types.ObjectId }[] = await ArtistProfileModel.find(filter).sort({ _id: 1 }).limit(BATCH).select("_id").lean().exec();
    if (!batch.length) return done;
    for (const profile of batch) {
      await recomputeArtistPricing(profile._id);
      done += 1;
    }
    lastId = batch[batch.length - 1]!._id;
    if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
  }
}

async function main(): Promise<void> {
  if (!env.MONGODB_URI) throw new Error("MONGODB_URI is required to backfill artist pricing.");
  await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB });
  try {
    const count = await backfillArtistPricing();
    process.stdout.write(`Updated pricing on ${count} artist profiles\n`);
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && /backfillArtistPricing\.[tj]s$/.test(process.argv[1])) {
  main().catch((error: unknown) => {
    process.stderr.write(`Backfill failed: ${error instanceof Error ? error.message : "Unknown error."}\n`);
    process.exitCode = 1;
  });
}

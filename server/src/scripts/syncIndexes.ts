import mongoose from "mongoose";
import { env } from "../config/env";
import { indexModels } from "../models";

async function syncIndexes(): Promise<void> {
  if (!env.MONGODB_URI) {
    throw new Error("MONGODB_URI is required to create database indexes.");
  }

  await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB });
  try {
    for (const model of indexModels) {
      await model.createIndexes();
      process.stdout.write(`Created indexes for ${model.collection.collectionName}\n`);
    }
  } finally {
    await mongoose.disconnect();
  }
}

syncIndexes().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown index creation error.";
  process.stderr.write(`Index creation failed: ${message}\n`);
  process.exitCode = 1;
});

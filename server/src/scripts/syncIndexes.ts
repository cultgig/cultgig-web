import mongoose from "mongoose";
import { env } from "../config/env";
import { indexModels } from "../models";

async function syncIndexes(): Promise<void> {
  if (!env.MONGODB_URI) {
    throw new Error("MONGODB_URI is required to create database indexes.");
  }

  await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB });
  try {
    // The old index allowed only one conversation per pair, which blocks a second application.
    await mongoose.connection.collection("conversations").dropIndex("participantsKey_1").catch((error: unknown) => {
      const code = (error as { codeName?: string }).codeName;
      if (code !== "IndexNotFound" && code !== "NamespaceNotFound") throw error;
    });
    // A collection may hold one text index. If an older one exists under another name, drop it so
    // "artistTextIndex" (name, tagline and bio, weighted) replaces it instead of clashing with it.
    const profiles = mongoose.connection.collection("artistProfiles");
    const existing = await profiles.indexes().catch(() => []);
    for (const index of existing) {
      if (index.name && index.name !== "artistTextIndex" && Object.values(index.key ?? {}).includes("text")) {
        await profiles.dropIndex(index.name);
        process.stdout.write(`Dropped old text index ${index.name} on artistProfiles\n`);
      }
    }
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

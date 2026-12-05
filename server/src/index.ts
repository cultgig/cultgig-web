import mongoose from "mongoose";
import { app } from "./app";
import { env } from "./config/env";
import { logger } from "./lib/logger";
import { mongoOps } from "./lib/opsCounter";

/** Free-plan databases pause and hiccup: fail in seconds, not minutes, and say so with a 503. */
const MONGO_OPTIONS = { serverSelectionTimeoutMS: 5_000, socketTimeoutMS: 20_000, waitQueueTimeoutMS: 5_000, monitorCommands: true };
const RECONNECT_MS = 10_000;

async function connect(uri: string): Promise<void> {
  try {
    await mongoose.connect(uri, { ...MONGO_OPTIONS, dbName: env.MONGODB_DB });
    mongoose.connection.getClient().on("commandStarted", () => mongoOps.record());
    logger.info("MongoDB connected.");
  } catch (error) {
    logger.error({ errorName: error instanceof Error ? error.name : "UnknownError" }, "MongoDB connection failed; trying again.");
    setTimeout(() => void connect(uri), RECONNECT_MS);
  }
}

function start(): void {
  // Listen first, so a database outage gets a friendly 503 instead of a refused connection.
  app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, maintenance: env.MAINTENANCE_MODE }, "Cultgig API listening.");
  });
  if (env.MONGODB_URI) {
    mongoose.set("bufferTimeoutMS", 5_000);
    mongoose.set("maxTimeMS", 10_000);
    void connect(env.MONGODB_URI);
  } else if (env.NODE_ENV !== "test") {
    logger.warn("MONGODB_URI is not set; database-backed RPC actions will be unavailable.");
  }
}

if (process.env.NODE_ENV !== "test") start();

import mongoose from "mongoose";
import { app } from "./app";
import { env } from "./config/env";
import { logger } from "./lib/logger";

async function start(): Promise<void> {
  if (env.MONGODB_URI) {
    await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB });
    logger.info("MongoDB connected.");
  } else if (env.NODE_ENV !== "test") {
    logger.warn("MONGODB_URI is not set; database-backed RPC actions will be unavailable.");
  }

  app.listen(env.PORT, () => {
    logger.info({ port: env.PORT }, "Cultgig API listening.");
  });
}

if (process.env.NODE_ENV !== "test") {
  void start().catch((error: unknown) => {
    logger.fatal({ errorName: error instanceof Error ? error.name : "UnknownError" }, "Server startup failed.");
    process.exitCode = 1;
  });
}

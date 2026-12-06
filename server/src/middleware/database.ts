import type { RequestHandler } from "express";
import mongoose from "mongoose";
import { env } from "../config/env";
import { connectDatabase } from "../lib/db";
import { mongoOps } from "../lib/opsCounter";

/**
 * Makes sure the database is connected before a request is handled. The first call connects; every
 * later call, on this instance or a warm serverless one, finds the cached connection and returns at once.
 * A connection failure becomes an ordinary error, which the error handler turns into a 503.
 */
export function ensureDatabase(options: { uri?: string; dbName?: string } = {}): RequestHandler {
  return (_request, _response, next) => {
    const uri = options.uri ?? env.MONGODB_URI;
    // Tests bring their own in-memory database; an unconfigured server answers without one.
    if (!uri || (options.uri === undefined && env.NODE_ENV === "test") || mongoose.connection.readyState === 1) {
      next();
      return;
    }
    connectDatabase(uri, options.dbName ?? env.MONGODB_DB, (client) => client.on("commandStarted", () => mongoOps.record()))
      .then(() => next(), next);
  };
}

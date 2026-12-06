import express from "express";
import mongoose from "mongoose";
import request from "supertest";
import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MONGO_CONNECT_OPTIONS, connectDatabase, resetDatabaseCacheForTests } from "../lib/db";
import { ensureDatabase } from "../middleware/database";

let memoryServer: MongoMemoryServer;

function handlerApp(uri: string) {
  const app = express();
  app.use(ensureDatabase({ uri, dbName: "cultgig-connection-tests" }));
  app.get("/ping", async (_request, response) => {
    await mongoose.connection.db!.admin().ping();
    response.json({ ok: true });
  });
  app.use((error: Error, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
    response.status(503).json({ ok: false, message: error.message });
  });
  return app;
}

describe("MongoDB connection for serverless hosts", () => {
  beforeAll(async () => {
    memoryServer = await MongoMemoryServer.create();
  });
  beforeEach(async () => {
    await mongoose.disconnect();
    resetDatabaseCacheForTests();
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await mongoose.disconnect();
    await memoryServer.stop();
  });

  it("opens exactly one connection for two sequential handler calls", async () => {
    const connect = vi.spyOn(mongoose, "connect");
    const app = handlerApp(memoryServer.getUri());

    expect((await request(app).get("/ping")).status).toBe(200);
    const client = mongoose.connection.getClient();
    expect((await request(app).get("/ping")).status).toBe(200);

    expect(connect).toHaveBeenCalledTimes(1);
    expect(mongoose.connection.getClient()).toBe(client);
  });

  it("shares one connection between calls that arrive together", async () => {
    const connect = vi.spyOn(mongoose, "connect");
    const app = handlerApp(memoryServer.getUri());
    const responses = await Promise.all([request(app).get("/ping"), request(app).get("/ping"), request(app).get("/ping")]);
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("keeps the pool small, with no idle sockets and bounded waits", async () => {
    const connect = vi.spyOn(mongoose, "connect");
    await connectDatabase(memoryServer.getUri(), "cultgig-connection-tests");
    expect(connect.mock.calls[0]?.[1]).toMatchObject({
      maxPoolSize: 5,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 8_000,
      socketTimeoutMS: 20_000,
    });
    expect(MONGO_CONNECT_OPTIONS.maxPoolSize).toBe(5);
  });

  it("survives a module reload: the cache lives on globalThis", async () => {
    const connect = vi.spyOn(mongoose, "connect");
    await connectDatabase(memoryServer.getUri(), "cultgig-connection-tests");
    vi.resetModules();
    const reloaded = await import("../lib/db");
    await reloaded.connectDatabase(memoryServer.getUri(), "cultgig-connection-tests");
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("forgets a failed attempt, so the next call tries again", async () => {
    const real = mongoose.connect.bind(mongoose);
    const connect = vi.spyOn(mongoose, "connect").mockRejectedValueOnce(new Error("cluster paused"));
    const app = handlerApp(memoryServer.getUri());
    expect((await request(app).get("/ping")).status).toBe(503);
    connect.mockImplementation(real as typeof mongoose.connect);
    expect((await request(app).get("/ping")).status).toBe(200);
    expect(connect).toHaveBeenCalledTimes(2);
  });
});

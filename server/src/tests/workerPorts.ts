import { MongoMemoryReplSet, MongoMemoryServer } from "mongodb-memory-server";

/**
 * Every test file starts its own MongoDB. Left to themselves, two files running side by side can
 * pick the same free port, and one then fails or talks to the other's database. Giving each Vitest
 * worker its own starting port avoids that. If the port is taken, the library chooses another.
 */
const port = 40_000 + Number(process.env.VITEST_POOL_ID ?? 0) * 20;

const createServer = MongoMemoryServer.create.bind(MongoMemoryServer);
MongoMemoryServer.create = (options) =>
  createServer({ ...options, instance: { port, ...options?.instance } });

const createReplicaSet = MongoMemoryReplSet.create.bind(MongoMemoryReplSet);
MongoMemoryReplSet.create = (options) =>
  createReplicaSet({ ...options, instanceOpts: options?.instanceOpts ?? [{ port }] });

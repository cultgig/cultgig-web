import mongoose from "mongoose";

/**
 * Any object in a query filter that carries a `$` operator is compared literally, so a value that
 * arrived from a request can never act as a query. Operators the server writes itself are marked
 * with `trusted()`; scripts/check-trusted-filters.mjs fails the lint if one is missed.
 */
mongoose.set("sanitizeFilter", true);

export const trusted = <T>(value: T): T => mongoose.trusted(value) as T;

/**
 * One MongoDB connection per process, kept on globalThis.
 *
 * On a serverless host a "warm" invocation reuses the previous one's module scope, and a reloaded
 * module still finds this cache, so a handler can call connectDatabase() on every request and
 * only the first one opens a connection. Never call mongoose.connect() anywhere else.
 *
 * Atlas free (M0) allows 500 connections in total and 100 operations per second, shared by every
 * instance. Five sockets per instance and none held open when idle keeps many cold starts well
 * inside that, and a short server-selection timeout turns a paused cluster into a fast 503.
 */
export const MONGO_CONNECT_OPTIONS = {
  maxPoolSize: 5,
  minPoolSize: 0,
  serverSelectionTimeoutMS: 8_000,
  socketTimeoutMS: 20_000,
  waitQueueTimeoutMS: 5_000,
  monitorCommands: true,
} as const;

interface DatabaseCache {
  /** The connection in flight, or already open. Cleared when it fails, so the next call retries. */
  promise: Promise<typeof mongoose> | null;
  key: string;
  /** Called once per real connect, for the operations counter. */
  opened: (client: ReturnType<typeof mongoose.connection.getClient>) => void;
}

const CACHE_KEY = Symbol.for("cultgig.mongo.connection");
const holder = globalThis as unknown as Record<symbol, DatabaseCache | undefined>;

function cache(): DatabaseCache {
  return (holder[CACHE_KEY] ??= { promise: null, key: "", opened: () => undefined });
}

export function connectDatabase(
  uri: string,
  dbName: string,
  onOpen?: DatabaseCache["opened"],
): Promise<typeof mongoose> {
  const state = cache();
  const key = `${uri}\u0000${dbName}`;
  // readyState 3 and 0 mean it was closed or never opened: only then is a new connect allowed.
  if (state.promise && state.key === key && (mongoose.connection.readyState === 1 || mongoose.connection.readyState === 2)) {
    return state.promise;
  }
  if (onOpen) state.opened = onOpen;
  state.key = key;
  state.promise = mongoose.connect(uri, { ...MONGO_CONNECT_OPTIONS, dbName }).then((connected) => {
    state.opened(connected.connection.getClient());
    return connected;
  }).catch((error: unknown) => {
    if (state.key === key) state.promise = null;
    throw error;
  });
  return state.promise;
}

export function resetDatabaseCacheForTests(): void {
  holder[CACHE_KEY] = undefined;
}

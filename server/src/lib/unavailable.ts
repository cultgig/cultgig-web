/** Errors that mean "the database is unreachable or too slow", not "we have a bug". */
const UNAVAILABLE_NAMES = new Set([
  "MongoNetworkError",
  "MongoNetworkTimeoutError",
  "MongoServerSelectionError",
  "MongooseServerSelectionError",
  "MongoNotConnectedError",
  "MongoTopologyClosedError",
  "MongoPoolClearedError",
  "MongoWaitQueueTimeoutError",
  "MongoOperationTimeoutError",
]);
/** MaxTimeMSExpired. */
const TIME_LIMIT_CODE = 50;

export function isDatabaseUnavailable(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { name, code, message } = error as { name?: unknown; code?: unknown; message?: unknown };
  if (typeof name === "string" && UNAVAILABLE_NAMES.has(name)) return true;
  if (code === TIME_LIMIT_CODE) return true;
  return typeof message === "string" && /buffering timed out|initial connection/i.test(message);
}

export const RETRY_AFTER_SECONDS = { unavailable: 30, maintenance: 300 } as const;

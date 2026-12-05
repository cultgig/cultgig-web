import { MongoMemoryServer } from "mongodb-memory-server";

/**
 * Starts one server before any test file runs, so the MongoDB binary is downloaded once. On a
 * fresh machine (CI) parallel test files otherwise download it together and trip over each
 * other's lock and temporary files.
 */
export default async function setup(): Promise<void> {
  const server = await MongoMemoryServer.create();
  await server.stop();
}

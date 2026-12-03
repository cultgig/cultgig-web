import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { UserModel } from "../models/User";

let memoryServer: MongoMemoryServer | undefined;

export async function startTestDatabase(): Promise<void> {
  memoryServer = await MongoMemoryServer.create();
  await mongoose.connect(memoryServer.getUri(), { dbName: "cultgig-tests" });
}

export async function stopTestDatabase(): Promise<void> {
  await mongoose.disconnect();
  await memoryServer?.stop();
  memoryServer = undefined;
}

export async function clearCollections(): Promise<void> {
  const collections = await mongoose.connection.db?.collections();
  await Promise.all((collections ?? []).map((collection) => collection.deleteMany({})));
}

export async function seedUser(overrides: Partial<{
  clerkUserId: string;
  email: string;
  displayName: string;
  roles: string[];
  activeRole: "artist" | "client";
}> = {}) {
  return UserModel.create({
    clerkUserId: "clerk_test_user",
    email: "test@example.com",
    displayName: "Test User",
    roles: ["client"],
    activeRole: "client",
    ...overrides,
  });
}

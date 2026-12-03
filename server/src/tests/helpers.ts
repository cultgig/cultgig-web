import mongoose from "mongoose";
import type { Request } from "express";
import { MongoMemoryServer } from "mongodb-memory-server";
import type { AuthDependencies, ClerkUserData } from "../middleware/auth";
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
  name: string;
  roles: string[];
  status: "active" | "suspended" | "deleted";
}> = {}) {
  return UserModel.create({
    clerkUserId: "clerk_test_user",
    email: "test@example.com",
    name: "Test User",
    roles: ["client"],
    ...overrides,
  });
}

export function createFakeAuthSession() {
  const sessions = new Map<string, string>();
  const profiles = new Map<string, ClerkUserData>();
  const deletedClerkUsers: string[] = [];

  const authDependencies: AuthDependencies = {
    getSessionUserId(request: Request) {
      const authorization = request.get("authorization") ?? "";
      const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
      return sessions.get(token) ?? null;
    },
    async getClerkUser(clerkUserId) {
      return profiles.get(clerkUserId) ?? {
        email: `${clerkUserId}@example.test`,
        name: `User ${clerkUserId}`,
        imageUrl: "",
      };
    },
    async deleteClerkUser(clerkUserId) {
      deletedClerkUsers.push(clerkUserId);
    },
  };

  return {
    authDependencies,
    deletedClerkUsers,
    authenticate(clerkUserId: string, profile?: ClerkUserData): { Authorization: string } {
      const token = `test-session-${sessions.size + 1}`;
      sessions.set(token, clerkUserId);
      if (profile) profiles.set(clerkUserId, profile);
      return { Authorization: `Bearer ${token}` };
    },
  };
}

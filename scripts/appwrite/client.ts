import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { AppwriteException, Client, Databases, Query, type Models } from "node-appwrite";

import { DATABASE_ID } from "./schema.ts";

const PAGE_SIZE = 100;

export function createAppwriteAdminClient() {
  const envFile = resolve(process.cwd(), ".env.local");
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }

  const endpoint = process.env.APPWRITE_ENDPOINT?.trim();
  const projectId = process.env.APPWRITE_PROJECT_ID?.trim();
  const apiKey = process.env.APPWRITE_API_KEY?.trim();
  const configuredDatabaseId = process.env.APPWRITE_DATABASE_ID?.trim();
  const missing = [
    !endpoint && "APPWRITE_ENDPOINT",
    !projectId && "APPWRITE_PROJECT_ID",
    !apiKey && "APPWRITE_API_KEY",
  ].filter(Boolean);

  if (missing.length) {
    throw new Error(`Missing server environment variable(s): ${missing.join(", ")}. Set them in .env.local.`);
  }
  if (configuredDatabaseId && configuredDatabaseId !== DATABASE_ID) {
    throw new Error(`APPWRITE_DATABASE_ID must be "${DATABASE_ID}" or unset for this schema.`);
  }

  const client = new Client()
    .setEndpoint(endpoint!)
    .setProject(projectId!)
    .setKey(apiKey!);

  return new Databases(client);
}

export function getErrorCode(error: unknown): number | undefined {
  if (error instanceof AppwriteException) return error.code;
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = error.code;
    return typeof code === "number" ? code : undefined;
  }
  return undefined;
}

export async function listAllAttributes(
  databases: Databases,
  collectionId: string,
): Promise<Models.AttributeList["attributes"]> {
  const attributes: Models.AttributeList["attributes"] = [];
  let offset = 0;

  while (true) {
    const page = await databases.listAttributes({
      databaseId: DATABASE_ID,
      collectionId,
      queries: [Query.limit(PAGE_SIZE), Query.offset(offset)],
    });
    attributes.push(...page.attributes);
    if (page.attributes.length < PAGE_SIZE || attributes.length >= page.total) return attributes;
    offset += page.attributes.length;
  }
}

export async function listAllIndexes(
  databases: Databases,
  collectionId: string,
): Promise<Models.IndexList["indexes"]> {
  const indexes: Models.IndexList["indexes"] = [];
  let offset = 0;

  while (true) {
    const page = await databases.listIndexes({
      databaseId: DATABASE_ID,
      collectionId,
      queries: [Query.limit(PAGE_SIZE), Query.offset(offset)],
    });
    indexes.push(...page.indexes);
    if (page.indexes.length < PAGE_SIZE || indexes.length >= page.total) return indexes;
    offset += page.indexes.length;
  }
}

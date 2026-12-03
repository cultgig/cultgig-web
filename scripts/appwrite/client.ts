import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { AppwriteException, Client, Query, TablesDB, type Models } from "node-appwrite";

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

  return new TablesDB(client);
}

export function getErrorCode(error: unknown): number | undefined {
  if (error instanceof AppwriteException) return error.code;
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = error.code;
    return typeof code === "number" ? code : undefined;
  }
  return undefined;
}

export async function listAllColumns(
  tablesDB: TablesDB,
  tableId: string,
): Promise<Models.ColumnList["columns"]> {
  const columns: Models.ColumnList["columns"] = [];
  let offset = 0;

  while (true) {
    const page = await tablesDB.listColumns({
      databaseId: DATABASE_ID,
      tableId,
      queries: [Query.limit(PAGE_SIZE), Query.offset(offset)],
    });
    columns.push(...page.columns);
    if (page.columns.length < PAGE_SIZE || columns.length >= page.total) return columns;
    offset += page.columns.length;
  }
}

export async function listAllIndexes(
  tablesDB: TablesDB,
  tableId: string,
): Promise<Models.ColumnIndexList["indexes"]> {
  const indexes: Models.ColumnIndexList["indexes"] = [];
  let offset = 0;

  while (true) {
    const page = await tablesDB.listIndexes({
      databaseId: DATABASE_ID,
      tableId,
      queries: [Query.limit(PAGE_SIZE), Query.offset(offset)],
    });
    indexes.push(...page.indexes);
    if (page.indexes.length < PAGE_SIZE || indexes.length >= page.total) return indexes;
    offset += page.indexes.length;
  }
}

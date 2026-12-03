import { Client, TablesDB, type Models } from "node-appwrite";
import { DomainError } from "./_shared/domain/errors";

export type DbRow = Models.Row & Record<string, unknown>;

export interface Database {
  getRow(tableId: string, rowId: string): Promise<DbRow>;
  createRow(tableId: string, rowId: string, data: Record<string, unknown>): Promise<DbRow>;
  updateRow(tableId: string, rowId: string, data: Record<string, unknown>): Promise<DbRow>;
}

export function getDb(platformApiKey?: string): Database {
  const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT ?? process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_FUNCTION_PROJECT_ID ?? process.env.APPWRITE_PROJECT_ID;
  const apiKey = process.env.APPWRITE_FUNCTION_API_KEY ??
    process.env.APPWRITE_API_KEY ??
    platformApiKey;
  const databaseId = process.env.APPWRITE_DATABASE_ID;
  if (!endpoint || !projectId || !apiKey || !databaseId) {
    throw new DomainError("not_configured", "The Appwrite Function database configuration is incomplete.");
  }

  const tablesDB = new TablesDB(
    new Client()
      .setEndpoint(endpoint)
      .setProject(projectId)
      .setKey(apiKey),
  );
  return {
    async getRow(tableId, rowId) {
      return await tablesDB.getRow({ databaseId, tableId, rowId }) as DbRow;
    },
    async createRow(tableId, rowId, data) {
      return await tablesDB.createRow({ databaseId, tableId, rowId, data }) as DbRow;
    },
    async updateRow(tableId, rowId, data) {
      return await tablesDB.updateRow({ databaseId, tableId, rowId, data }) as DbRow;
    },
  };
}

export function getErrorCode(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  const code = error.code;
  return typeof code === "number" ? code : undefined;
}

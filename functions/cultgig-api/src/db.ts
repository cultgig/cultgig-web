import { Client, Query, TablesDB, Users, type Models } from "node-appwrite";
import { DomainError } from "./_shared/domain/errors";

export type DbRow = Models.Row & Record<string, unknown>;

export interface RowQuery {
  equal?: readonly { attribute: string; values: readonly (string | number | boolean)[] }[];
  isNotNull?: readonly string[];
  orderDesc?: string;
  limit?: number;
}

export interface AppwriteUser {
  email: string;
  name: string;
  phone: string;
  emailVerification: boolean;
  createdAt: string;
}

export interface Database {
  getRow(tableId: string, rowId: string): Promise<DbRow>;
  listRows(tableId: string, query?: RowQuery): Promise<DbRow[]>;
  getAppwriteUser(userId: string): Promise<AppwriteUser>;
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
  const users = new Users(
    new Client()
      .setEndpoint(endpoint)
      .setProject(projectId)
      .setKey(apiKey),
  );
  return {
    async getRow(tableId, rowId) {
      return await tablesDB.getRow({ databaseId, tableId, rowId }) as DbRow;
    },
    async listRows(tableId, query = {}) {
      const queries = [
        ...(query.equal ?? []).map(({ attribute, values }) => Query.equal(attribute, [...values])),
        ...(query.isNotNull ?? []).map((attribute) => Query.isNotNull(attribute)),
        ...(query.orderDesc ? [Query.orderDesc(query.orderDesc)] : []),
        Query.limit(query.limit ?? 5_000),
      ];
      const result = await tablesDB.listRows({ databaseId, tableId, queries });
      return result.rows as DbRow[];
    },
    async getAppwriteUser(userId) {
      const user = await users.get({ userId });
      return {
        email: user.email,
        name: user.name,
        phone: user.phone,
        emailVerification: user.emailVerification,
        createdAt: user.$createdAt,
      };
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

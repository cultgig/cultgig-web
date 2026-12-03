import type { Models } from "node-appwrite";

import {
  createAppwriteAdminClient,
  getErrorCode,
  listAllColumns,
  listAllIndexes,
} from "./client.ts";
import {
  DATABASE_ID,
  tables,
  type ColumnSchema,
  type IndexSchema,
} from "./schema.ts";

type ExistingColumn = Models.ColumnList["columns"][number];
type ExistingIndex = Models.ColumnIndexList["indexes"][number];

function columnMatches(expected: ColumnSchema, actual: ExistingColumn): boolean {
  const typeMatches =
    actual.type === expected.type ||
    (expected.type === "enum" && actual.type === "string") ||
    (expected.type === "float" && actual.type === "double");
  return (
    typeMatches &&
    actual.required === expected.required &&
    Boolean(actual.array) === Boolean(expected.array) &&
    (expected.type !== "string" || ("size" in actual && actual.size === expected.size)) &&
    (expected.type !== "enum" ||
      ("elements" in actual &&
        JSON.stringify([...actual.elements].sort()) === JSON.stringify([...(expected.elements ?? [])].sort())))
  );
}

function indexMatches(expected: IndexSchema, actual: ExistingIndex): boolean {
  return actual.type === expected.type &&
    JSON.stringify(actual.columns) === JSON.stringify(expected.columns);
}

async function main(): Promise<void> {
  const tablesDB = createAppwriteAdminClient();
  const issues: string[] = [];

  try {
    const database = await tablesDB.get({ databaseId: DATABASE_ID });
    if (database.name !== "cultgigdb") {
      issues.push(`Expected database "${DATABASE_ID}" to be named "cultgigdb".`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Database "${DATABASE_ID}" is unavailable: ${message}`);
  }

  for (const table of tables) {
    let remote: Models.Table;
    try {
      remote = await tablesDB.getTable({ databaseId: DATABASE_ID, tableId: table.id });
    } catch (error) {
      if (getErrorCode(error) === 404) {
        issues.push(`Missing table: ${table.id}`);
        continue;
      }
      throw error;
    }

    const permissions = remote.$permissions ?? [];
    if (permissions.length > 0) {
      issues.push(`${table.id}: table-level permissions must be empty (found ${permissions.length}).`);
    }
    if (permissions.some((permission) => /read\s*\(\s*["']?any["']?\s*\)/i.test(permission))) {
      issues.push(`${table.id}: table-level read permission for "any" is not allowed.`);
    }
    if (remote.rowSecurity !== true) {
      issues.push(`${table.id}: rowSecurity must be true.`);
    }

    const columns = new Map(
      (await listAllColumns(tablesDB, table.id)).map((column) => [column.key, column]),
    );
    for (const expected of table.columns) {
      const actual = columns.get(expected.key);
      if (!actual) {
        issues.push(`${table.id}: missing column "${expected.key}".`);
      } else if (!columnMatches(expected, actual)) {
        issues.push(`${table.id}.${expected.key}: column definition does not match schema.`);
      } else if (actual.status !== "available") {
        issues.push(`${table.id}.${expected.key}: column status is ${actual.status}.`);
      }
    }

    const indexes = new Map(
      (await listAllIndexes(tablesDB, table.id)).map((index) => [index.key, index]),
    );
    for (const expected of table.indexes) {
      const actual = indexes.get(expected.key);
      if (!actual) {
        issues.push(`${table.id}: missing index "${expected.key}".`);
      } else if (!indexMatches(expected, actual)) {
        issues.push(`${table.id}.${expected.key}: index definition does not match schema.`);
      } else if (actual.status !== "available") {
        issues.push(`${table.id}.${expected.key}: index status is ${actual.status}.`);
      }
    }
  }

  if (issues.length) {
    console.error(`Appwrite schema check failed with ${issues.length} issue(s):`);
    for (const issue of issues) console.error(`- ${issue}`);
    process.exitCode = 1;
    return;
  }

  console.log(`Appwrite schema verified: ${tables.length} tables; table permissions are empty.`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Appwrite schema check failed: ${message}`);
  process.exitCode = 1;
});

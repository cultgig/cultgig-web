import {
  TablesDBIndexType,
  type TablesDB,
  type Models,
} from "node-appwrite";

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
  type TableSchema,
  type IndexSchema,
} from "./schema.ts";

const MAX_PARALLEL_CREATES = 6;
const WAIT_TIMEOUT_MS = 120_000;

type ExistingColumn = Models.ColumnList["columns"][number];
type ExistingIndex = Models.ColumnIndexList["indexes"][number];

function assertColumnMatches(
  tableId: string,
  expected: ColumnSchema,
  actual: ExistingColumn,
): void {
  const typeMatches =
    actual.type === expected.type ||
    (expected.type === "enum" && actual.type === "string") ||
    (expected.type === "float" && actual.type === "double");
  const matches =
    typeMatches &&
    actual.required === expected.required &&
    Boolean(actual.array) === Boolean(expected.array) &&
    (expected.type !== "string" || ("size" in actual && actual.size === expected.size)) &&
    (expected.type !== "enum" ||
      ("elements" in actual &&
        JSON.stringify([...actual.elements].sort()) === JSON.stringify([...(expected.elements ?? [])].sort())));

  if (!matches) {
    throw new Error(
      `Schema mismatch for ${tableId}.${expected.key}: expected ${expected.type}, ` +
      `required=${expected.required}, array=${Boolean(expected.array)}${expected.size ? `, size=${expected.size}` : ""}.`,
    );
  }
}

function assertIndexMatches(tableId: string, expected: IndexSchema, actual: ExistingIndex): void {
  if (
    actual.type !== expected.type ||
    JSON.stringify(actual.columns) !== JSON.stringify(expected.columns)
  ) {
    throw new Error(`Schema mismatch for index ${tableId}.${expected.key}.`);
  }
}

async function inBatches<T>(
  values: readonly T[],
  callback: (value: T) => Promise<void>,
): Promise<void> {
  for (let start = 0; start < values.length; start += MAX_PARALLEL_CREATES) {
    await Promise.all(values.slice(start, start + MAX_PARALLEL_CREATES).map(callback));
  }
}

async function createColumn(
  tablesDB: TablesDB,
  tableId: string,
  column: ColumnSchema,
): Promise<void> {
  const common = {
    databaseId: DATABASE_ID,
    tableId,
    key: column.key,
    required: column.required,
    array: column.array ?? false,
    ...(column.description ? { description: column.description } : {}),
  };

  switch (column.type) {
    case "string":
      await tablesDB.createStringColumn({
        ...common,
        size: column.size!,
      });
      return;
    case "mediumtext":
      await tablesDB.createMediumtextColumn(common);
      return;
    case "enum":
      await tablesDB.createEnumColumn({
        ...common,
        elements: [...(column.elements ?? [])],
      });
      return;
    case "integer":
      await tablesDB.createIntegerColumn({
        ...common,
        ...(column.min !== undefined ? { min: column.min } : {}),
        ...(column.max !== undefined ? { max: column.max } : {}),
      });
      return;
    case "float":
      await tablesDB.createFloatColumn({
        ...common,
        ...(column.min !== undefined ? { min: column.min } : {}),
        ...(column.max !== undefined ? { max: column.max } : {}),
      });
      return;
    case "boolean":
      await tablesDB.createBooleanColumn(common);
  }
}

async function waitForColumns(
  tablesDB: TablesDB,
  table: TableSchema,
): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (true) {
    const current = new Map(
      (await listAllColumns(tablesDB, table.id)).map((column) => [column.key, column]),
    );
    const pending: string[] = [];

    for (const expected of table.columns) {
      const actual = current.get(expected.key);
      if (!actual) {
        pending.push(expected.key);
        continue;
      }
      if (actual.status === "failed" || actual.status === "stuck") {
        throw new Error(`Appwrite could not provision column ${table.id}.${expected.key} (${actual.status}).`);
      }
      assertColumnMatches(table.id, expected, actual);
      if (actual.status !== "available") pending.push(expected.key);
    }

    if (pending.length === 0) return;
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for columns in ${table.id}: ${pending.join(", ")}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

async function createIndex(
  tablesDB: TablesDB,
  tableId: string,
  index: IndexSchema,
): Promise<void> {
  const types = {
    key: TablesDBIndexType.Key,
    unique: TablesDBIndexType.Unique,
    fulltext: TablesDBIndexType.Fulltext,
  } as const;
  await tablesDB.createIndex({
    databaseId: DATABASE_ID,
    tableId,
    key: index.key,
    type: types[index.type],
    columns: [...index.columns],
  });
}

async function waitForIndexes(
  tablesDB: TablesDB,
  table: TableSchema,
): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (true) {
    const current = new Map(
      (await listAllIndexes(tablesDB, table.id)).map((index) => [index.key, index]),
    );
    const pending: string[] = [];

    for (const expected of table.indexes) {
      const actual = current.get(expected.key);
      if (!actual) {
        pending.push(expected.key);
        continue;
      }
      if (actual.status === "failed" || actual.status === "stuck") {
        throw new Error(`Appwrite could not provision index ${table.id}.${expected.key} (${actual.status}).`);
      }
      assertIndexMatches(table.id, expected, actual);
      if (actual.status !== "available") pending.push(expected.key);
    }

    if (pending.length === 0) return;
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for indexes in ${table.id}: ${pending.join(", ")}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

async function ensureTable(
  tablesDB: TablesDB,
  table: TableSchema,
): Promise<boolean> {
  let changed = false;
  let current: Models.Table;

  try {
    current = await tablesDB.getTable({ databaseId: DATABASE_ID, tableId: table.id });
  } catch (error) {
    if (getErrorCode(error) !== 404) throw error;
    try {
      current = await tablesDB.createTable({
        databaseId: DATABASE_ID,
        tableId: table.id,
        name: table.id,
        permissions: [...table.tablePermissions],
        rowSecurity: table.rowSecurity,
      });
      changed = true;
    } catch (createError) {
      if (getErrorCode(createError) !== 409) throw createError;
      current = await tablesDB.getTable({ databaseId: DATABASE_ID, tableId: table.id });
    }
  }

  const permissions = current.$permissions ?? [];
  if (
    permissions.length !== table.tablePermissions.length ||
    permissions.some((permission, index) => permission !== table.tablePermissions[index]) ||
    current.rowSecurity !== table.rowSecurity
  ) {
    await tablesDB.updateTable({
      databaseId: DATABASE_ID,
      tableId: table.id,
      permissions: [...table.tablePermissions],
      rowSecurity: table.rowSecurity,
    });
    changed = true;
  }

  const columns = new Map(
    (await listAllColumns(tablesDB, table.id)).map((column) => [column.key, column]),
  );
  const missingColumns: ColumnSchema[] = [];
  for (const expected of table.columns) {
    const actual = columns.get(expected.key);
    if (actual) assertColumnMatches(table.id, expected, actual);
    else missingColumns.push(expected);
  }

  await inBatches(missingColumns, async (column) => {
    await createColumn(tablesDB, table.id, column);
    changed = true;
  });
  await waitForColumns(tablesDB, table);

  const indexes = new Map(
    (await listAllIndexes(tablesDB, table.id)).map((index) => [index.key, index]),
  );
  const missingIndexes: IndexSchema[] = [];
  for (const expected of table.indexes) {
    const actual = indexes.get(expected.key);
    if (actual) assertIndexMatches(table.id, expected, actual);
    else missingIndexes.push(expected);
  }

  await inBatches(missingIndexes, async (index) => {
    await createIndex(tablesDB, table.id, index);
    changed = true;
  });
  await waitForIndexes(tablesDB, table);

  return changed;
}

async function verifyExistingDatabase(tablesDB: TablesDB): Promise<void> {
  let database: Models.Database;
  try {
    database = await tablesDB.get({ databaseId: DATABASE_ID });
  } catch (error) {
    if (getErrorCode(error) === 404) {
      throw new Error(
        `Required database "${DATABASE_ID}" was not found. Setup never creates or deletes databases.`,
      );
    }
    throw error;
  }

  if (database.name !== "cultgigdb") {
    throw new Error(`Expected database "${DATABASE_ID}" to be named "cultgigdb". No database was changed.`);
  }
}

function envTableName(tableId: string): string {
  return tableId
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toUpperCase();
}

async function main(): Promise<void> {
  const tablesDB = createAppwriteAdminClient();
  await verifyExistingDatabase(tablesDB);
  let changed = false;

  for (const table of tables) {
    changed = (await ensureTable(tablesDB, table)) || changed;
  }

  console.log(changed ? "Appwrite schema applied." : "up to date");
  console.log("\nTable IDs to add to your VITE environment:");
  console.log(`VITE_APPWRITE_DATABASE_ID=${DATABASE_ID}`);
  for (const table of tables) {
    console.log(`VITE_APPWRITE_${envTableName(table.id)}_TABLE_ID=${table.id}`);
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Appwrite setup failed: ${message}`);
  process.exitCode = 1;
});

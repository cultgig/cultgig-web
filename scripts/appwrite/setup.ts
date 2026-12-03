import {
  DatabasesIndexType,
  type Databases,
  type Models,
} from "node-appwrite";

import {
  createAppwriteAdminClient,
  getErrorCode,
  listAllAttributes,
  listAllIndexes,
} from "./client.ts";
import {
  DATABASE_ID,
  schema,
  type AttributeSchema,
  type CollectionSchema,
  type IndexSchema,
} from "./schema.ts";

const MAX_PARALLEL_CREATES = 6;
const WAIT_TIMEOUT_MS = 120_000;

type ExistingAttribute = Models.AttributeList["attributes"][number];
type ExistingIndex = Models.IndexList["indexes"][number];

function assertAttributeMatches(
  collectionId: string,
  expected: AttributeSchema,
  actual: ExistingAttribute,
): void {
  const matches =
    actual.type === expected.type &&
    actual.required === expected.required &&
    Boolean(actual.array) === Boolean(expected.array) &&
    (expected.type !== "string" || ("size" in actual && actual.size === expected.size)) &&
    (expected.type !== "enum" ||
      ("elements" in actual &&
        JSON.stringify([...actual.elements].sort()) === JSON.stringify([...(expected.elements ?? [])].sort())));

  if (!matches) {
    throw new Error(
      `Schema mismatch for ${collectionId}.${expected.key}: expected ${expected.type}, ` +
      `required=${expected.required}, array=${Boolean(expected.array)}${expected.size ? `, size=${expected.size}` : ""}.`,
    );
  }
}

function assertIndexMatches(collectionId: string, expected: IndexSchema, actual: ExistingIndex): void {
  if (
    actual.type !== expected.type ||
    JSON.stringify(actual.attributes) !== JSON.stringify(expected.attributes)
  ) {
    throw new Error(`Schema mismatch for index ${collectionId}.${expected.key}.`);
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

async function createAttribute(
  databases: Databases,
  collectionId: string,
  attribute: AttributeSchema,
): Promise<void> {
  const common = {
    databaseId: DATABASE_ID,
    collectionId,
    key: attribute.key,
    required: attribute.required,
    array: attribute.array ?? false,
    ...(attribute.description ? { description: attribute.description } : {}),
  };

  switch (attribute.type) {
    case "string":
      await databases.createStringAttribute({
        ...common,
        size: attribute.size!,
      });
      return;
    case "enum":
      await databases.createEnumAttribute({
        ...common,
        elements: [...(attribute.elements ?? [])],
      });
      return;
    case "integer":
      await databases.createIntegerAttribute({
        ...common,
        ...(attribute.min !== undefined ? { min: attribute.min } : {}),
        ...(attribute.max !== undefined ? { max: attribute.max } : {}),
      });
      return;
    case "float":
      await databases.createFloatAttribute({
        ...common,
        ...(attribute.min !== undefined ? { min: attribute.min } : {}),
        ...(attribute.max !== undefined ? { max: attribute.max } : {}),
      });
      return;
    case "boolean":
      await databases.createBooleanAttribute(common);
  }
}

async function waitForAttributes(
  databases: Databases,
  collection: CollectionSchema,
): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (true) {
    const current = new Map(
      (await listAllAttributes(databases, collection.id)).map((attribute) => [attribute.key, attribute]),
    );
    const pending: string[] = [];

    for (const expected of collection.attributes) {
      const actual = current.get(expected.key);
      if (!actual) {
        pending.push(expected.key);
        continue;
      }
      if (actual.status === "failed" || actual.status === "stuck") {
        throw new Error(`Appwrite could not provision attribute ${collection.id}.${expected.key} (${actual.status}).`);
      }
      assertAttributeMatches(collection.id, expected, actual);
      if (actual.status !== "available") pending.push(expected.key);
    }

    if (pending.length === 0) return;
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for attributes in ${collection.id}: ${pending.join(", ")}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

async function createIndex(
  databases: Databases,
  collectionId: string,
  index: IndexSchema,
): Promise<void> {
  const types = {
    key: DatabasesIndexType.Key,
    unique: DatabasesIndexType.Unique,
    fulltext: DatabasesIndexType.Fulltext,
  } as const;
  await databases.createIndex({
    databaseId: DATABASE_ID,
    collectionId,
    key: index.key,
    type: types[index.type],
    attributes: [...index.attributes],
  });
}

async function waitForIndexes(
  databases: Databases,
  collection: CollectionSchema,
): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (true) {
    const current = new Map(
      (await listAllIndexes(databases, collection.id)).map((index) => [index.key, index]),
    );
    const pending: string[] = [];

    for (const expected of collection.indexes) {
      const actual = current.get(expected.key);
      if (!actual) {
        pending.push(expected.key);
        continue;
      }
      if (actual.status === "failed" || actual.status === "stuck") {
        throw new Error(`Appwrite could not provision index ${collection.id}.${expected.key} (${actual.status}).`);
      }
      assertIndexMatches(collection.id, expected, actual);
      if (actual.status !== "available") pending.push(expected.key);
    }

    if (pending.length === 0) return;
    if (Date.now() >= deadline) {
      throw new Error(`Timed out waiting for indexes in ${collection.id}: ${pending.join(", ")}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

async function ensureCollection(
  databases: Databases,
  collection: CollectionSchema,
): Promise<boolean> {
  let changed = false;
  let current: Models.Collection;

  try {
    current = await databases.getCollection(DATABASE_ID, collection.id);
  } catch (error) {
    if (getErrorCode(error) !== 404) throw error;
    try {
      current = await databases.createCollection({
        databaseId: DATABASE_ID,
        collectionId: collection.id,
        name: collection.id,
        permissions: [...collection.collectionPermissions],
        documentSecurity: collection.documentSecurity,
      });
      changed = true;
    } catch (createError) {
      if (getErrorCode(createError) !== 409) throw createError;
      current = await databases.getCollection(DATABASE_ID, collection.id);
    }
  }

  const permissions = current.$permissions ?? [];
  if (
    permissions.length !== collection.collectionPermissions.length ||
    permissions.some((permission, index) => permission !== collection.collectionPermissions[index]) ||
    current.documentSecurity !== collection.documentSecurity
  ) {
    await databases.updateCollection({
      databaseId: DATABASE_ID,
      collectionId: collection.id,
      permissions: [...collection.collectionPermissions],
      documentSecurity: collection.documentSecurity,
    });
    changed = true;
  }

  const attributes = new Map(
    (await listAllAttributes(databases, collection.id)).map((attribute) => [attribute.key, attribute]),
  );
  const missingAttributes: AttributeSchema[] = [];
  for (const expected of collection.attributes) {
    const actual = attributes.get(expected.key);
    if (actual) assertAttributeMatches(collection.id, expected, actual);
    else missingAttributes.push(expected);
  }

  await inBatches(missingAttributes, async (attribute) => {
    await createAttribute(databases, collection.id, attribute);
    changed = true;
  });
  await waitForAttributes(databases, collection);

  const indexes = new Map(
    (await listAllIndexes(databases, collection.id)).map((index) => [index.key, index]),
  );
  const missingIndexes: IndexSchema[] = [];
  for (const expected of collection.indexes) {
    const actual = indexes.get(expected.key);
    if (actual) assertIndexMatches(collection.id, expected, actual);
    else missingIndexes.push(expected);
  }

  await inBatches(missingIndexes, async (index) => {
    await createIndex(databases, collection.id, index);
    changed = true;
  });
  await waitForIndexes(databases, collection);

  return changed;
}

async function verifyExistingDatabase(databases: Databases): Promise<void> {
  let database: Models.Database;
  try {
    database = await databases.get({ databaseId: DATABASE_ID });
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

function envCollectionName(collectionId: string): string {
  return collectionId
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toUpperCase();
}

async function main(): Promise<void> {
  const databases = createAppwriteAdminClient();
  await verifyExistingDatabase(databases);
  let changed = false;

  for (const collection of schema) {
    changed = (await ensureCollection(databases, collection)) || changed;
  }

  console.log(changed ? "Appwrite schema applied." : "up to date");
  console.log("\nCollection IDs to add to your VITE environment:");
  console.log(`VITE_APPWRITE_DATABASE_ID=${DATABASE_ID}`);
  for (const collection of schema) {
    console.log(`VITE_APPWRITE_${envCollectionName(collection.id)}_COLLECTION_ID=${collection.id}`);
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Appwrite setup failed: ${message}`);
  process.exitCode = 1;
});

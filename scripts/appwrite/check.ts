import type { Models } from "node-appwrite";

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
  type IndexSchema,
} from "./schema.ts";

type ExistingAttribute = Models.AttributeList["attributes"][number];
type ExistingIndex = Models.IndexList["indexes"][number];

function attributeMatches(expected: AttributeSchema, actual: ExistingAttribute): boolean {
  return (
    actual.type === expected.type &&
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
    JSON.stringify(actual.attributes) === JSON.stringify(expected.attributes);
}

async function main(): Promise<void> {
  const databases = createAppwriteAdminClient();
  const issues: string[] = [];

  try {
    const database = await databases.get({ databaseId: DATABASE_ID });
    if (database.name !== "cultgigdb") {
      issues.push(`Expected database "${DATABASE_ID}" to be named "cultgigdb".`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Database "${DATABASE_ID}" is unavailable: ${message}`);
  }

  for (const collection of schema) {
    let remote: Models.Collection;
    try {
      remote = await databases.getCollection(DATABASE_ID, collection.id);
    } catch (error) {
      if (getErrorCode(error) === 404) {
        issues.push(`Missing collection: ${collection.id}`);
        continue;
      }
      throw error;
    }

    const permissions = remote.$permissions ?? [];
    if (permissions.length > 0) {
      issues.push(`${collection.id}: collection-level permissions must be empty (found ${permissions.length}).`);
    }
    if (permissions.some((permission) => /read\s*\(\s*["']?any["']?\s*\)/i.test(permission))) {
      issues.push(`${collection.id}: collection-level read permission for "any" is not allowed.`);
    }
    if (remote.documentSecurity !== true) {
      issues.push(`${collection.id}: documentSecurity must be true.`);
    }

    const attributes = new Map(
      (await listAllAttributes(databases, collection.id)).map((attribute) => [attribute.key, attribute]),
    );
    for (const expected of collection.attributes) {
      const actual = attributes.get(expected.key);
      if (!actual) {
        issues.push(`${collection.id}: missing attribute "${expected.key}".`);
      } else if (!attributeMatches(expected, actual)) {
        issues.push(`${collection.id}.${expected.key}: attribute definition does not match schema.`);
      } else if (actual.status !== "available") {
        issues.push(`${collection.id}.${expected.key}: attribute status is ${actual.status}.`);
      }
    }

    const indexes = new Map(
      (await listAllIndexes(databases, collection.id)).map((index) => [index.key, index]),
    );
    for (const expected of collection.indexes) {
      const actual = indexes.get(expected.key);
      if (!actual) {
        issues.push(`${collection.id}: missing index "${expected.key}".`);
      } else if (!indexMatches(expected, actual)) {
        issues.push(`${collection.id}.${expected.key}: index definition does not match schema.`);
      } else if (actual.status !== "available") {
        issues.push(`${collection.id}.${expected.key}: index status is ${actual.status}.`);
      }
    }
  }

  if (issues.length) {
    console.error(`Appwrite schema check failed with ${issues.length} issue(s):`);
    for (const issue of issues) console.error(`- ${issue}`);
    process.exitCode = 1;
    return;
  }

  console.log(`Appwrite schema verified: ${schema.length} collections; collection permissions are empty.`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Appwrite schema check failed: ${message}`);
  process.exitCode = 1;
});

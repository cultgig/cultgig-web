import { createHash } from "node:crypto";
import { ID } from "node-appwrite";
import type { NotificationKind } from "./_shared/types/marketplace";
import { DomainError } from "./_shared/domain/errors";
import { getDb, getErrorCode, type Database, type DbRow } from "./db";

export interface UserDocument extends DbRow {
  emailVerified?: boolean;
  roles?: unknown;
  activeRole?: string;
  status?: string;
}

export interface NotificationInput {
  userId: string;
  kind: NotificationKind;
  title: string;
  detail: string;
  path: string;
}

export function now(): string {
  return new Date().toISOString();
}

export function today(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const part = (type: "year" | "month" | "day") => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function newId(): string {
  return ID.unique();
}

export async function requireUser(userId: string | null | undefined, db: Database = getDb()): Promise<UserDocument> {
  if (!userId?.trim()) throw new DomainError("unauthenticated", "Sign in to continue.");

  let user: DbRow;
  try {
    user = await db.getRow("users", userId);
  } catch (error) {
    if (getErrorCode(error) === 404) throw new DomainError("not_found", "Your account could not be found.");
    throw error;
  }

  if (user.status !== "active") throw new DomainError("forbidden", "This account is not active.");
  return user;
}

export function requireVerifiedEmail(userDoc: UserDocument): void {
  if (userDoc.emailVerified !== true) {
    throw new DomainError("forbidden", "Verify your email first.");
  }
}

function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

async function getOptionalRow(db: Database, tableId: string, rowId: string): Promise<DbRow | null> {
  try {
    return await db.getRow(tableId, rowId);
  } catch (error) {
    if (getErrorCode(error) === 404) return null;
    throw error;
  }
}

export async function rateLimit(
  key: string,
  max: number,
  windowSeconds: number,
  db: Database = getDb(),
  clock: () => string = now,
): Promise<void> {
  if (!key.trim() || !Number.isInteger(max) || max < 1 || !Number.isFinite(windowSeconds) || windowSeconds <= 0) {
    throw new DomainError("invalid_input", "Rate limit settings are invalid.");
  }

  const hashedKey = hashKey(key);
  const rowId = hashedKey.slice(0, 32);
  const timestamp = clock();
  const currentTime = Date.parse(timestamp);
  if (!Number.isFinite(currentTime)) throw new DomainError("conflict", "The server clock is unavailable.");

  let existing = await getOptionalRow(db, "rateLimits", rowId);
  if (!existing) {
    try {
      await db.createRow("rateLimits", rowId, {
        key: hashedKey,
        count: 1,
        windowStart: timestamp,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      return;
    } catch (error) {
      if (getErrorCode(error) !== 409) throw error;
      existing = await db.getRow("rateLimits", rowId);
    }
  }

  const count = typeof existing.count === "number" ? existing.count : 0;
  const windowStart = typeof existing.windowStart === "string" ? Date.parse(existing.windowStart) : Number.NaN;
  const inWindow = Number.isFinite(windowStart) &&
    currentTime >= windowStart &&
    currentTime - windowStart < windowSeconds * 1_000;

  if (inWindow && count >= max) {
    throw new DomainError("conflict", "Too many requests. Please try again later.");
  }

  await db.updateRow("rateLimits", rowId, {
    count: inWindow ? count + 1 : 1,
    windowStart: inWindow ? existing.windowStart : timestamp,
    updatedAt: timestamp,
  });
}

export async function audit(
  actor: string | null,
  action: string,
  entity: { type: string; id: string },
  meta: Record<string, unknown>,
  db: Database = getDb(),
): Promise<void> {
  const timestamp = now();
  const serializedMeta = JSON.stringify(meta);
  if (serializedMeta.length > 4_000) {
    throw new DomainError("invalid_input", "Audit metadata is too large.");
  }

  await db.createRow("auditEvents", newId(), {
    ...(actor ? { actorUserId: actor } : {}),
    action,
    entityType: entity.type,
    entityId: entity.id,
    meta: serializedMeta,
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

export async function withIdempotency<T>(
  key: string,
  fn: () => Promise<T>,
  db: Database = getDb(),
): Promise<T> {
  if (!key.trim()) throw new DomainError("invalid_input", "An idempotency key is required.");
  const hashedKey = hashKey(key);
  const rowId = hashedKey.slice(0, 32);
  const timestamp = now();
  let record = await getOptionalRow(db, "idempotencyKeys", rowId);
  let createdByThisCall = false;

  if (!record) {
    try {
      record = await db.createRow("idempotencyKeys", rowId, {
        key: hashedKey,
        status: "pending",
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      createdByThisCall = true;
    } catch (error) {
      if (getErrorCode(error) !== 409) throw error;
      record = await db.getRow("idempotencyKeys", rowId);
    }
  }

  if (record.status === "completed" && typeof record.resultJson === "string") {
    return JSON.parse(record.resultJson) as T;
  }
  if (record.status !== "pending") {
    throw new DomainError("conflict", "This request cannot be safely retried.");
  }
  if (!createdByThisCall) {
    throw new DomainError("conflict", "A request with this idempotency key is already in progress.");
  }

  const result = await fn();
  const resultJson = JSON.stringify(result);
  if (resultJson === undefined || resultJson.length > 16_384) {
    throw new DomainError("conflict", "The idempotent result could not be stored.");
  }
  await db.updateRow("idempotencyKeys", rowId, {
    status: "completed",
    resultJson,
    updatedAt: now(),
  });
  return result;
}

export async function notify(_notification: NotificationInput): Promise<void> {
  // Replaced with the preference-aware notification service in the next backend iteration.
}

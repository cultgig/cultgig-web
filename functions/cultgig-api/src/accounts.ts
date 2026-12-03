import { DomainError } from "./_shared/domain/errors";
import type { MarketplaceRole, UserAccount } from "./_shared/types/marketplace";
import { getErrorCode, type AppwriteUser, type Database, type DbRow } from "./db";
import { mapViewer } from "./snapshot";

const defaultSettings = {
  notifEmail: true,
  notifMessages: true,
  notifProposals: true,
  notifBookings: true,
  notifMarketing: false,
  profileVisibility: "public",
  showCityOnProfile: true,
  blockedUserIds: [],
};

async function ensureSettings(db: Database, userId: string, timestamp: string): Promise<void> {
  try {
    await db.getRow("userSettings", userId);
    return;
  } catch (error) {
    if (getErrorCode(error) !== 404) throw error;
  }

  try {
    await db.createRow("userSettings", userId, {
      userId,
      ...defaultSettings,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  } catch (error) {
    if (getErrorCode(error) !== 409) throw error;
  }
}

function toUserAccount(row: DbRow, account: AppwriteUser, userId: string): UserAccount {
  const viewer = mapViewer(row, account, userId);
  if (!viewer) throw new DomainError("forbidden", "This account is not active.");
  return viewer;
}

export async function getViewerAccount(
  db: Database,
  userId: string,
  row: DbRow | null,
): Promise<UserAccount> {
  if (!row) throw new DomainError("not_found", "Your account could not be found.");
  const account = await db.getAppwriteUser(userId);
  return toUserAccount(row, account, userId);
}

export async function bootstrapUserAccount(
  db: Database,
  userId: string,
  roleHint: MarketplaceRole | undefined,
  timestamp: string,
): Promise<UserAccount> {
  let row: DbRow | null;
  try {
    row = await db.getRow("users", userId);
  } catch (error) {
    if (getErrorCode(error) !== 404) throw error;
    row = null;
  }

  const account = await db.getAppwriteUser(userId);
  if (!row) {
    const role = roleHint ?? "client";
    try {
      row = await db.createRow("users", userId, {
        email: account.email,
        displayName: account.name.trim() || account.email.split("@")[0] || "Cultgig member",
        phone: account.phone,
        city: "",
        avatarUrl: "",
        avatarPublicId: "",
        roles: [role],
        activeRole: role,
        onboardingArtist: "not_started",
        onboardingClient: "not_started",
        status: "active",
        emailVerified: account.emailVerification,
        createdAt: account.createdAt || timestamp,
        updatedAt: timestamp,
      });
    } catch (error) {
      if (getErrorCode(error) !== 409) throw error;
      row = await db.getRow("users", userId);
    }
  }

  if (row.status !== "active") throw new DomainError("forbidden", "This account is not active.");
  await ensureSettings(db, userId, timestamp);
  return toUserAccount(row, account, userId);
}

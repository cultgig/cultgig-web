import { Types } from "mongoose";
import { z } from "zod";
import { MAX_SAVED_ARTISTS, type SavedArtistsPage, type ToggleSavedResult } from "../../../../src/domain/publicProfile";
import { trusted } from "../../lib/db";
import { DomainError } from "../../lib/errors";
import { ArtistProfileModel, SavedArtistModel } from "../../models/Marketplace";
import { UserModel } from "../../models/User";
import type { AuthenticatedUser } from "../../middleware/auth";
import { CARD_PROJECTION, toCard } from "../search/artistSearch";

export const SAVED_PAGE_SIZE = 12;

export const listSavedArtistsInput = z.object({
  cursor: z.string().max(200).optional(),
}).strict();

export const toggleSavedInput = z.object({
  artistProfileId: z.string().trim().regex(/^[a-f\d]{24}$/i),
  /** The state to end in. Omit to flip. Sending it makes a retry harmless. */
  saved: z.boolean().optional(),
}).strict();

export async function toggleSavedArtist(
  user: AuthenticatedUser,
  input: z.output<typeof toggleSavedInput>,
): Promise<ToggleSavedResult> {
  const clientId = new Types.ObjectId(user.id);
  const artistId = new Types.ObjectId(input.artistProfileId);
  const existing = await SavedArtistModel.exists({ clientId, artistId });
  const want = input.saved ?? !existing;

  if (!want) {
    if (existing) await SavedArtistModel.deleteOne({ clientId, artistId });
    return { saved: false };
  }
  if (existing) return { saved: true };

  const profile = await ArtistProfileModel.findOne({ _id: artistId, status: "published" }).select("userId").lean().exec();
  if (!profile) throw new DomainError("not_found", "This artist profile isn't available.");
  if (String(profile.userId) === user.id) throw new DomainError("invalid_input", "You can't save your own profile.");
  try {
    await SavedArtistModel.create({ clientId, artistId });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return { saved: true };
    throw error;
  }
  // The unique index makes the insert safe; the count after it keeps two quick saves from passing the cap.
  if (await SavedArtistModel.countDocuments({ clientId }) > MAX_SAVED_ARTISTS) {
    await SavedArtistModel.deleteOne({ clientId, artistId });
    throw new DomainError("conflict", `You can save up to ${MAX_SAVED_ARTISTS} artists. Remove one to save another.`);
  }
  return { saved: true };
}

export async function savedArtistIds(userId: string): Promise<string[]> {
  const rows = await SavedArtistModel.find({ clientId: new Types.ObjectId(userId) })
    .select("artistId")
    .sort({ createdAt: -1, _id: -1 })
    .limit(MAX_SAVED_ARTISTS)
    .lean()
    .exec();
  return rows.map((row: any) => String(row.artistId));
}

function decodeCursor(cursor: string): { createdAt: Date; id: Types.ObjectId } {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { t?: unknown; i?: unknown };
    const createdAt = new Date(String(parsed.t));
    if (Number.isNaN(createdAt.getTime()) || typeof parsed.i !== "string" || !Types.ObjectId.isValid(parsed.i)) throw new Error();
    return { createdAt, id: new Types.ObjectId(parsed.i) };
  } catch {
    throw new DomainError("invalid_input", "The saved list cursor is invalid.");
  }
}

/** Newest first. Artists who are no longer published are left out and counted, never named. */
export async function listSavedArtists(
  user: AuthenticatedUser,
  input: z.output<typeof listSavedArtistsInput>,
): Promise<SavedArtistsPage> {
  const clientId = new Types.ObjectId(user.id);
  const after = input.cursor ? decodeCursor(input.cursor) : null;
  const rows = await SavedArtistModel.find({
    clientId,
    ...(after ? { $or: [{ createdAt: trusted({ $lt: after.createdAt }) }, { createdAt: after.createdAt, _id: trusted({ $lt: after.id }) }] } : {}),
  })
    .select("artistId createdAt")
    .sort({ createdAt: -1, _id: -1 })
    .limit(SAVED_PAGE_SIZE + 1)
    .lean()
    .exec() as { _id: Types.ObjectId; artistId: Types.ObjectId; createdAt: Date }[];
  const page = rows.slice(0, SAVED_PAGE_SIZE);
  const last = page.at(-1);

  const profiles = page.length
    ? await ArtistProfileModel.find({ _id: trusted({ $in: page.map((row) => row.artistId) }), status: "published" })
      .select({ ...CARD_PROJECTION, userId: 1 })
      .lean()
      .exec() as Record<string, any>[]
    : [];
  const activeOwners = profiles.length
    ? new Set((await UserModel.find({ _id: trusted({ $in: profiles.map((p) => p.userId) }), status: "active" }).select("_id").lean().exec()).map((u: any) => String(u._id)))
    : new Set<string>();
  const byId = new Map(profiles.filter((p) => activeOwners.has(String(p.userId))).map((p) => [String(p._id), p]));

  const items = page.flatMap((row) => {
    const profile = byId.get(String(row.artistId));
    return profile ? [{ ...toCard(profile, undefined), savedAt: row.createdAt.toISOString() }] : [];
  });
  return {
    items,
    nextCursor: rows.length > page.length && last
      ? Buffer.from(JSON.stringify({ t: last.createdAt.toISOString(), i: String(last._id) })).toString("base64url")
      : null,
    hiddenCount: page.length - items.length,
  };
}

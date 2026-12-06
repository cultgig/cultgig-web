import { Types } from "mongoose";
import { ArtistProfileModel, ServiceModel } from "../../models/Marketplace";

/**
 * Keeps artistProfiles.minServicePricePaise / maxServicePricePaise equal to the cheapest and dearest
 * ACTIVE service. Call it after every service create, update, toggle or delete. Two operations, and
 * only on a write by the artist, never on a search.
 */
export async function recomputeArtistPricing(artistId: Types.ObjectId | string): Promise<{ min: number | null; max: number | null }> {
  const id = new Types.ObjectId(String(artistId));
  const [row] = await ServiceModel.aggregate<{ min: number; max: number }>([
    { $match: { artistId: id, isActive: true } },
    { $group: { _id: null, min: { $min: "$basePricePaise" }, max: { $max: "$basePricePaise" } } },
  ]).exec();
  const min = typeof row?.min === "number" ? row.min : null;
  const max = typeof row?.max === "number" ? row.max : null;
  await ArtistProfileModel.updateOne(
    { _id: id },
    { $set: { minServicePricePaise: min, maxServicePricePaise: max } },
    { timestamps: false },
  ).exec();
  return { min, max };
}

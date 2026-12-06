import { BookmarkSimple, MapPin } from "@phosphor-icons/react";
import { RatingStars, UserAvatar } from "@/components/shared/primitives";
import { SafeImage } from "@/components/shared/SafeImage";
import { getCategory } from "@/data/categories";
import type { ArtistCardDto } from "@/domain/artistSearch";
import { formatInr, formatPaise } from "@/domain/money";
import { mediaUrl } from "@/domain/mediaUrl";
import { appConfig } from "@/config/env";
import { Link, useRouter } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { ArtistProfile } from "@/types/marketplace";

export function priceLabel(artist: Pick<ArtistProfile, "pricingMode" | "startingPriceInr" | "priceMaxInr">): string {
  if (artist.pricingMode === "quote_required" || artist.startingPriceInr === null) return "Quote on request";
  if (artist.pricingMode === "range" && artist.priceMaxInr) return `${formatInr(artist.startingPriceInr)} to ${formatInr(artist.priceMaxInr)}`;
  if (artist.pricingMode === "fixed_package") return `${formatInr(artist.startingPriceInr)} package`;
  return `From ${formatInr(artist.startingPriceInr)}`;
}

export function SaveArtistButton({ artistId, className, withLabel = false }: { artistId: string; className?: string; withLabel?: boolean }) {
  const { viewer, savedArtistIds, run } = useMarketplace();
  const { navigate, pathname } = useRouter();
  const saved = savedArtistIds.includes(artistId);
  const onClick = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!viewer) {
      navigate(`/sign-in?redirect=${encodeURIComponent(pathname)}`);
      return;
    }
    await run((b) => b.market.toggleSavedArtist(artistId), { success: saved ? "Removed from saved artists" : "Saved to your shortlist" });
  };
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={saved}
      aria-label={saved ? "Remove from saved artists" : "Save artist"}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 touch:min-h-11 touch:min-w-11 rounded-full border px-2.5 py-1.5 type-label-sm shadow-xs transition-colors",
        saved ? "border-line-selected bg-brand-subtle text-brand" : "border-line bg-surface text-ink hover:bg-surface-low",
        className,
      )}
    >
      <BookmarkSimple size={16} weight={saved ? "fill" : "regular"} aria-hidden />
      {withLabel && (saved ? "Saved" : "Save")}
    </button>
  );
}

/** A card shows a public ID (Cloudinary) or, in demo mode, a plain image address. */
function cardImage(publicId: string): string {
  if (!publicId) return "";
  if (/^https?:\/\//.test(publicId)) return publicId;
  try {
    return mediaUrl(publicId, { kind: "image", w: 640 }, appConfig.cloudinaryCloudName);
  } catch {
    return "";
  }
}

export function fromPriceLabel(fromPricePaise: number | null): string {
  return fromPricePaise === null ? "Quote on request" : `From ${formatPaise(fromPricePaise)}`;
}

export function ArtistCard({ artist }: { artist: ArtistCardDto }) {
  const category = getCategory(artist.primaryCategory);
  return (
    <article className="group relative flex flex-col overflow-hidden rounded-xl border border-line bg-surface transition-colors hover:border-line-strong has-[a:focus-visible]:outline has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-line-focus">
      <div className="relative aspect-[4/3] overflow-hidden bg-surface-container">
        <SafeImage src={cardImage(artist.coverPublicId)} alt={`${artist.displayName}, ${category?.label ?? "portfolio"}`} width={640} height={480} className="size-full object-cover transition-transform duration-enter group-hover:scale-[1.02]" />
        <div className="absolute right-3 top-3 z-10">
          <SaveArtistButton artistId={artist.id} />
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-5">
        <div className="flex items-center gap-3">
          <UserAvatar name={artist.displayName} src={cardImage(artist.avatarPublicId)} className="size-9" />
          <div className="min-w-0">
            <h3 className="truncate type-h4 text-ink-strong">
              <Link to={`/artists/${artist.slug}`} className="after:absolute after:inset-0 focus-visible:outline-none">
                {artist.displayName}
              </Link>
            </h3>
            <p className="truncate type-caption text-ink-secondary">{category?.label ?? "Creative professional"}</p>
          </div>
        </div>
        {artist.specialtyChips.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label="Specialties">
            {artist.specialtyChips.map((chip) => (
              <li key={chip} className="rounded-full bg-surface-container px-2.5 py-0.5 type-caption text-ink-secondary">{chip}</li>
            ))}
          </ul>
        )}
        <p className="inline-flex items-center gap-1.5 type-caption text-ink-secondary">
          <MapPin size={14} className="shrink-0" aria-hidden /> {artist.city}
          <span aria-hidden>·</span> {artist.responseLabel}
        </p>
        <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <p className="figure type-label text-ink-strong">{fromPriceLabel(artist.fromPricePaise)}</p>
          {artist.ratingCount > 0 ? <RatingStars value={artist.ratingAvg} count={artist.ratingCount} /> : <span className="type-caption text-ink-secondary">No reviews yet</span>}
        </div>
      </div>
    </article>
  );
}

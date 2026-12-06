import { useState } from "react";
import { MusicNotes, Play, LinkSimple } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SafeImage } from "@/components/shared/SafeImage";
import { EmptyState } from "@/components/shared/states";
import { toUserMessage } from "@/domain/errors";
import type { PublicPortfolioItem } from "@/domain/publicProfile";
import { publicImage } from "./images";

function tilePicture(item: PublicPortfolioItem): string {
  if (item.kind === "image") return item.publicId ? publicImage(item.publicId, 640) : item.url;
  return item.posterUrl;
}

function Tile({ item, onOpen }: { item: PublicPortfolioItem; onOpen: () => void }) {
  const picture = tilePicture(item);
  const Icon = item.kind === "video" ? Play : item.kind === "audio" ? MusicNotes : LinkSimple;
  const kindLabel = item.kind === "image" ? "photo" : item.kind === "link" ? "link" : item.kind;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group relative block aspect-[4/3] w-full overflow-hidden rounded-xl border border-line bg-surface-container text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-line-focus"
    >
      <span className="sr-only">Open {kindLabel}: {item.title}</span>
      {picture ? (
        <SafeImage src={picture} alt="" width={640} height={480} className="size-full object-cover" />
      ) : (
        <span className="flex size-full items-center justify-center text-ink-secondary" aria-hidden><Icon size={32} /></span>
      )}
      {item.kind !== "image" && (
        <span aria-hidden className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 type-caption text-ink shadow-xs">
          <Icon size={12} weight="fill" /> {item.kind}
        </span>
      )}
    </button>
  );
}

/** Only ever started by the visitor: media is `preload="none"` and nothing autoplays. */
function Player({ item }: { item: PublicPortfolioItem }) {
  if (item.kind === "image") {
    return <SafeImage src={item.publicId ? publicImage(item.publicId, 1080) : item.url} alt={item.title} width={1080} height={810} className="max-h-[70vh] w-full rounded-lg object-contain" />;
  }
  if (item.kind === "audio") {
    return <audio controls preload="none" src={item.url} className="w-full">Your browser can't play this audio sample.</audio>;
  }
  if (item.kind === "video") {
    return <video controls preload="none" poster={item.posterUrl || undefined} src={item.url} className="max-h-[70vh] w-full rounded-lg">Your browser can't play this video sample.</video>;
  }
  return (
    <Button asChild variant="outline">
      <a href={item.url} target="_blank" rel="noopener noreferrer"><LinkSimple aria-hidden /> Open link</a>
    </Button>
  );
}

export function PortfolioGallery({
  items,
  hasMore,
  onLoadMore,
}: {
  items: PublicPortfolioItem[];
  hasMore: boolean;
  onLoadMore: () => Promise<void>;
}) {
  const [open, setOpen] = useState<PublicPortfolioItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const more = async () => {
    setLoading(true);
    setError(null);
    try {
      await onLoadMore();
    } catch (failure) {
      setError(toUserMessage(failure, "Couldn't load more work. Check your connection and try again."));
    } finally {
      setLoading(false);
    }
  };

  if (!items.length) return <EmptyState compact title="No portfolio items yet" description="Ask the artist for recent work in your quote request." />;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => <Tile key={item.id} item={item} onOpen={() => setOpen(item)} />)}
      </div>
      {error && <p role="alert" className="type-body-sm text-status-error">{error}</p>}
      {hasMore && <Button variant="outline" disabled={loading} onClick={() => void more()}>{loading ? "Loading…" : "Show more work"}</Button>}
      <Dialog open={Boolean(open)} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent className="sm:max-w-3xl">
          {open && (
            <>
              <DialogHeader>
                <DialogTitle>{open.title}</DialogTitle>
                <DialogDescription>{open.caption || `A ${open.kind === "image" ? "photo" : open.kind} from the artist's portfolio.`}</DialogDescription>
              </DialogHeader>
              <Player item={open} />
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

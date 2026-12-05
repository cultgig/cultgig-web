import { useCallback, useEffect, useMemo, useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  ArrowDown,
  ArrowUp,
  ImagesSquare,
  LinkSimple,
  MusicNotes,
  Plus,
  Star,
  Trash,
  VideoCamera,
} from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MediaUploader } from "@/components/shared/MediaUploader";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { EmptyState, ErrorState } from "@/components/shared/states";
import { Field, PageHeader } from "@/components/shared/primitives";
import { SafeImage } from "@/components/shared/SafeImage";
import { MEDIA_LIMITS } from "@/domain/mediaLimits";
import { DomainError, toUserMessage } from "@/domain/errors";
import { usePageMeta } from "@/hooks/usePageMeta";
import { useMarketplace } from "@/state/MarketplaceContext";
import type { AddPortfolioItemInput } from "@/services/backend/types";
import type { PortfolioItem, PortfolioKind, PortfolioMediaType } from "@/types/marketplace";

type AddKind = PortfolioKind;

const PURPOSE_BY_KIND: Record<PortfolioMediaType, "portfolioImage" | "portfolioVideo" | "portfolioAudio"> = {
  image: "portfolioImage",
  video: "portfolioVideo",
  audio: "portfolioAudio",
};

function SortablePortfolioCard({
  item,
  index,
  count,
  saving,
  onMove,
  onCover,
  onDelete,
  onSave,
  onPlay,
}: {
  item: PortfolioItem;
  index: number;
  count: number;
  saving: boolean;
  onMove: (index: number, direction: -1 | 1) => void;
  onCover: (item: PortfolioItem) => void;
  onDelete: (item: PortfolioItem) => void;
  onSave: (item: PortfolioItem, patch: { title: string; caption: string }) => void;
  onPlay: (item: PortfolioItem) => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [caption, setCaption] = useState(item.caption);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const changed = title.trim() !== item.title || caption.trim() !== item.caption;
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.6 : 1,
  };

  useEffect(() => {
    setTitle(item.title);
    setCaption(item.caption);
  }, [item.caption, item.title]);

  return (
    <article
      ref={setNodeRef}
      style={style}
      className="min-w-0 overflow-hidden rounded-xl border border-line bg-surface shadow-sm"
    >
      <div className="relative aspect-[4/3] bg-surface-low">
        {item.type === "image" ? (
          <SafeImage src={item.mediaUrl} alt={item.title} width={640} height={480} className="h-full w-full object-cover" />
        ) : item.type === "video" ? (
          <button
            type="button"
            className="flex h-full w-full flex-col items-center justify-center gap-2"
            onClick={() => onPlay(item)}
            aria-label={`Play ${item.title}`}
          >
            {item.posterUrl
              ? <SafeImage src={item.posterUrl} alt="" width={640} height={480} className="absolute inset-0 h-full w-full object-cover" />
              : <VideoCamera size={36} aria-hidden />}
            <span className="relative rounded-full bg-overlay-scrim px-4 py-2 text-sm font-medium text-ink-inverse">Play video</span>
          </button>
        ) : item.type === "audio" ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 p-4">
            <MusicNotes size={36} aria-hidden />
            <audio src={item.mediaUrl} controls preload="none" className="w-full" aria-label={`${item.title} audio sample`} />
          </div>
        ) : (
          <a
            href={item.mediaUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-full flex-col items-center justify-center gap-3 p-4 text-center text-ink-secondary"
            aria-label={`Open ${item.title} link in a new tab`}
          >
            {item.posterUrl
              ? <SafeImage src={item.posterUrl} alt="" width={640} height={480} className="absolute inset-0 h-full w-full object-cover" />
              : <LinkSimple size={36} aria-hidden />}
            <span className="relative rounded-full bg-overlay-scrim px-3 py-2 text-sm font-medium text-ink-inverse">Open link ↗</span>
          </a>
        )}
        {item.featured && (
          <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-brand-light px-2 py-1 text-xs font-semibold text-ink">
            <Star size={14} weight="fill" aria-hidden /> Cover
          </span>
        )}
        <button
          type="button"
          className="absolute right-2 top-2 min-h-11 min-w-11 rounded-lg bg-surface/95 text-ink shadow"
          aria-label={`Drag to reorder ${item.title}`}
          {...attributes}
          {...listeners}
        >
          <span aria-hidden>⠿</span>
        </button>
      </div>

      <div className="space-y-3 p-3">
        <label className="block">
          <Input value={title} maxLength={80} onChange={(event) => setTitle(event.target.value)} aria-label={`Title for ${item.title}`} />
        </label>
        <label className="block">
          <Textarea value={caption} maxLength={240} rows={2} onChange={(event) => setCaption(event.target.value)} aria-label={`Caption for ${item.title}`} />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="min-h-11"
            disabled={!changed || !title.trim() || saving}
            onClick={() => onSave(item, { title: title.trim(), caption: caption.trim() })}
          >
            Save
          </Button>
          <Button
            variant={item.featured ? "secondary" : "ghost"}
            size="sm"
            className="min-h-11"
            disabled={saving || item.featured}
            onClick={() => onCover(item)}
            aria-pressed={item.featured}
          >
            <Star size={16} aria-hidden /> {item.featured ? "Cover item" : "Set as cover"}
          </Button>
          <div className="ml-auto flex gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="min-h-11 min-w-11"
              disabled={index === 0 || saving}
              onClick={() => onMove(index, -1)}
              aria-label={`Move ${item.title} up`}
            >
              <ArrowUp aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="min-h-11 min-w-11"
              disabled={index === count - 1 || saving}
              onClick={() => onMove(index, 1)}
              aria-label={`Move ${item.title} down`}
            >
              <ArrowDown aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="min-h-11 min-w-11 text-status-error"
              disabled={saving}
              onClick={() => onDelete(item)}
              aria-label={`Delete ${item.title}`}
            >
              <Trash aria-hidden />
            </Button>
          </div>
        </div>
      </div>
    </article>
  );
}

export default function ArtistPortfolioPage() {
  usePageMeta("Portfolio");
  const { myArtistProfile, backend, run } = useMarketplace();
  const [items, setItems] = useState<PortfolioItem[]>(myArtistProfile?.portfolio ?? []);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<AddKind>("image");
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");
  const [url, setUrl] = useState("");
  const [permitted, setPermitted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<PortfolioItem | null>(null);
  const [playing, setPlaying] = useState<PortfolioItem | null>(null);
  const countByKind = useMemo(() => ({
    image: items.filter((item) => item.type === "image").length,
    video: items.filter((item) => item.type === "video").length,
    audio: items.filter((item) => item.type === "audio").length,
    link: items.filter((item) => item.type === "link").length,
  }), [items]);
  const canAddKind = (candidate: AddKind) => candidate === "link"
    ? countByKind.link < 5
    : countByKind[candidate] < MEDIA_LIMITS[PURPOSE_BY_KIND[candidate]].maxFiles;
  const hasAvailableSlot = (["image", "video", "audio", "link"] as const).some(canAddKind);
  const portfolioRequirementMissing = myArtistProfile?.publishGate?.missing.some(
    ({ item }) => item.includes("3 active portfolio items"),
  ) ?? items.length < 3;

  const loadPortfolio = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await backend.market.listMyPortfolio();
      setItems(result);
    } catch (error) {
      setLoadError(toUserMessage(error, "We couldn't load your portfolio. Check your connection and try again."));
    } finally {
      setLoading(false);
    }
  }, [backend]);

  useEffect(() => {
    void loadPortfolio();
  }, [loadPortfolio]);

  useEffect(() => {
    if (!loading && !loadError && myArtistProfile?.portfolio) {
      setItems(myArtistProfile.portfolio);
    }
  }, [loadError, loading, myArtistProfile?.portfolio]);

  const closeAdd = (open: boolean) => {
    setAdding(open);
    if (!open) {
      setFormError(null);
      setTitle("");
      setCaption("");
      setUrl("");
      setPermitted(false);
      setKind("image");
    }
  };

  const addLink = async () => {
    setFormError(null);
    if (!title.trim() || !url.trim() || !permitted) {
      setFormError("Add a title, link, and confirm you have permission to share this work.");
      return;
    }
    const input: AddPortfolioItemInput = {
      kind: "link",
      url: url.trim(),
      title: title.trim(),
      caption: caption.trim(),
      ownershipConfirmed: true,
    };
    setSaving(true);
    const created = await run((b) => b.market.addPortfolioItem(input), { success: "Link added" });
    setSaving(false);
    if (!created) {
      setFormError("We couldn't add that link. Check that it uses an allowed site and try again.");
      return;
    }
    closeAdd(false);
  };

  const addUploaded = async (media: { publicId: string }) => {
    if (kind === "link") return;
    const input: AddPortfolioItemInput = {
      kind,
      publicId: media.publicId,
      title: title.trim(),
      caption: caption.trim(),
      ownershipConfirmed: true,
    };
    const created = await run((b) => b.market.addPortfolioItem(input), { success: "Added to portfolio" });
    if (!created) throw new DomainError("conflict", "This upload couldn't be added. Please try again.");
    closeAdd(false);
  };

  const move = async (index: number, direction: -1 | 1) => {
    const orderedIds = items.map((item) => item.id);
    const target = index + direction;
    if (target < 0 || target >= orderedIds.length) return;
    [orderedIds[index], orderedIds[target]] = [orderedIds[target], orderedIds[index]];
    setSaving(true);
    await run((b) => b.market.reorderPortfolio(orderedIds), { success: "Order saved" });
    setSaving(false);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = items.findIndex((item) => item.id === active.id);
    const newIndex = items.findIndex((item) => item.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const orderedIds = [...items];
    const [moved] = orderedIds.splice(oldIndex, 1);
    orderedIds.splice(newIndex, 0, moved);
    setSaving(true);
    void run((b) => b.market.reorderPortfolio(orderedIds.map((item) => item.id)), { success: "Order saved" })
      .finally(() => setSaving(false));
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-1">
      <PageHeader
        title="Portfolio"
        description="Show clients the work you’re proud of. Add photos, video, audio, or links, then arrange them in the order you want."
        actions={(
          <Button onClick={() => setAdding(true)} disabled={!hasAvailableSlot || saving} className="min-h-11">
            <Plus aria-hidden /> Add work
          </Button>
        )}
      />

      <div className="flex flex-wrap gap-2" aria-label="Portfolio quotas">
        <QuotaChip label="Photos" count={countByKind.image} max={MEDIA_LIMITS.portfolioImage.maxFiles} />
        <QuotaChip label="Videos" count={countByKind.video} max={MEDIA_LIMITS.portfolioVideo.maxFiles} />
        <QuotaChip label="Audio" count={countByKind.audio} max={MEDIA_LIMITS.portfolioAudio.maxFiles} />
        <QuotaChip label="Links" count={countByKind.link} max={5} />
      </div>

      {portfolioRequirementMissing && (
        <div className="rounded-xl border border-brand/30 bg-brand-subtle p-4 text-sm text-ink">
          <strong>Portfolio: at least 3 active items to publish.</strong>{" "}
          Add {3 - items.length} more item{3 - items.length === 1 ? "" : "s"} to meet this profile-strength requirement.
          <a className="ml-1 underline" href="/artist/profile">View your publish checklist</a>
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Loading portfolio" aria-busy="true">
          {Array.from({ length: 3 }, (_, index) => <div key={index} className="aspect-[4/3] animate-pulse rounded-xl bg-surface-low" />)}
        </div>
      ) : loadError ? (
        <ErrorState title="We couldn't load your portfolio" description={loadError} onRetry={() => void loadPortfolio()} />
      ) : items.length ? (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={items.map((item) => item.id)} strategy={rectSortingStrategy}>
            <div className="grid min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="Portfolio items">
              {items.map((item, index) => (
                <SortablePortfolioCard
                  key={item.id}
                  item={item}
                  index={index}
                  count={items.length}
                  saving={saving}
                  onMove={(itemIndex, direction) => void move(itemIndex, direction)}
                  onCover={(selected) => {
                    setSaving(true);
                    void run((b) => b.market.setCoverItem(selected.id), { success: "Cover updated" })
                      .finally(() => setSaving(false));
                  }}
                  onDelete={setRemoving}
                  onPlay={setPlaying}
                  onSave={(selected, patch) => {
                    setSaving(true);
                    void run((b) => b.market.updatePortfolioItem(selected.id, patch), { success: "Changes saved" })
                      .finally(() => setSaving(false));
                  }}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      ) : (
        <EmptyState
          icon={ImagesSquare}
          title="Start with a strong first impression"
          description="Add three recent examples—such as an event photo, a short performance clip, and a client-ready detail shot. A focused portfolio helps clients picture your work."
          action={{ label: "Add your first item", onClick: () => setAdding(true) }}
        />
      )}

      <Dialog open={adding} onOpenChange={closeAdd}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
          <DialogHeader><DialogTitle>Add to your portfolio</DialogTitle></DialogHeader>
          <Field id="portfolio-kind" label="What are you adding?">
            <select
              id="portfolio-kind"
              value={kind}
              onChange={(event) => {
                setKind(event.target.value as AddKind);
                setFormError(null);
              }}
              className="min-h-11 w-full rounded-md border border-line bg-background px-3 text-ink"
            >
              <option value="image" disabled={!canAddKind("image")}>Photo</option>
              <option value="video" disabled={!canAddKind("video")}>Video</option>
              <option value="audio" disabled={!canAddKind("audio")}>Audio</option>
              <option value="link" disabled={!canAddKind("link")}>External link</option>
            </select>
          </Field>
          <Field id="portfolio-title" label="Title">
            <Input id="portfolio-title" value={title} maxLength={80} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. An intimate garden wedding" />
            <p className="text-right text-xs text-ink-secondary">{title.length}/80</p>
          </Field>
          <Field id="portfolio-caption" label="Caption (optional)">
            <Textarea id="portfolio-caption" rows={2} value={caption} maxLength={240} onChange={(event) => setCaption(event.target.value)} />
            <p className="text-right text-xs text-ink-secondary">{caption.length}/240</p>
          </Field>
          {kind === "link" ? (
            <>
              <Field id="portfolio-url" label="Link">
                <Input id="portfolio-url" type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://youtube.com/..." />
                <p className="mt-1 text-xs text-ink-secondary">YouTube, Vimeo, SoundCloud, Spotify, and Instagram links are supported.</p>
              </Field>
              <label className="flex min-h-11 items-center gap-3 text-sm text-ink">
                <input type="checkbox" checked={permitted} onChange={(event) => setPermitted(event.target.checked)} />
                I own this work or have permission to share it.
              </label>
              <DialogFooter>
                <Button variant="outline" className="min-h-11" onClick={() => closeAdd(false)}>Cancel</Button>
                <Button className="min-h-11" disabled={saving || !canAddKind("link")} onClick={() => void addLink()}>Add link</Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <label className="flex min-h-11 items-center gap-3 text-sm text-ink">
                <input type="checkbox" checked={permitted} onChange={(event) => setPermitted(event.target.checked)} />
                I own this work or have permission to share it.
              </label>
              <MediaUploader
                key={kind}
                purpose={PURPOSE_BY_KIND[kind]}
                currentCount={countByKind[kind]}
                disabled={!title.trim() || !permitted || saving || !canAddKind(kind)}
                onUploaded={(media) => addUploaded(media)}
              />
              <DialogFooter>
                <Button variant="outline" className="min-h-11" onClick={() => closeAdd(false)}>Done</Button>
              </DialogFooter>
            </>
          )}
          {formError && <p className="text-sm text-status-error" role="alert">{formError}</p>}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove “${removing?.title ?? "this item"}”?`}
        description="This item will disappear from your public profile."
        confirmLabel="Remove item"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          setSaving(true);
          await run((b) => b.market.removePortfolioItem(removing.id), { success: "Item removed" });
          setSaving(false);
          setRemoving(null);
        }}
      />

      <Dialog open={Boolean(playing)} onOpenChange={(open) => !open && setPlaying(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>{playing?.title ?? "Video preview"}</DialogTitle></DialogHeader>
          {playing?.type === "video" && (
            <video
              src={playing.mediaUrl}
              poster={playing.posterUrl}
              controls
              preload="none"
              playsInline
              className="max-h-[70dvh] w-full rounded-lg bg-ink-strong"
              aria-label={playing.title}
            />
          )}
        </DialogContent>
      </Dialog>

    </div>
  );
}

function QuotaChip({ label, count, max }: { label: string; count: number; max: number }) {
  return (
    <span className="rounded-full border border-line bg-surface px-3 py-2 text-sm text-ink-secondary">
      <strong className="text-ink">{label}</strong> {count}/{max}
    </span>
  );
}

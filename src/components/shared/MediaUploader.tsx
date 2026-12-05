import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { ArrowClockwise, CloudArrowUp, Trash, X } from "@phosphor-icons/react";
import { toUserMessage } from "@/domain/errors";
import { UPLOADS_PAUSED_MESSAGE } from "@/domain/freeLimits";
import { serviceStatus, useServiceStatus } from "@/lib/serviceStatus";
import { MEDIA_LIMITS, mediaAllowedFormats, type MediaPurpose } from "@/domain/mediaLimits";
import type { UploadedMedia } from "@/services/backend/types";
import { useMarketplace } from "@/state/MarketplaceContext";
import { Button } from "@/components/ui/button";

interface UploadRow {
  id: string;
  file: File;
  progress: number;
  error: string | null;
  controller: AbortController | null;
}

interface MediaUploaderProps {
  purpose: MediaPurpose;
  currentCount?: number;
  contextId?: string;
  multiple?: boolean;
  disabled?: boolean;
  /** A one-line attach control, for composers. */
  compact?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onUploaded: (media: UploadedMedia, file: File) => void | Promise<void>;
}

const PURPOSE_LABELS: Record<MediaPurpose, string> = {
  avatar: "profile photo",
  cover: "cover image",
  portfolioImage: "portfolio photos",
  portfolioVideo: "portfolio videos",
  portfolioAudio: "portfolio audio",
  chatImage: "chat images",
  disputeEvidence: "evidence images",
};

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function MediaUploader({
  purpose,
  currentCount = 0,
  contextId,
  multiple = false,
  disabled = false,
  compact = false,
  onBusyChange,
  onUploaded,
}: MediaUploaderProps) {
  const { backend } = useMarketplace();
  const inputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [completed, setCompleted] = useState(0);
  const [startingCount] = useState(currentCount);
  const [dragging, setDragging] = useState(false);
  const { uploadsPausedUntil } = useServiceStatus();
  const uploadsPaused = uploadsPausedUntil > Date.now();
  const [, rerender] = useState(0);
  useEffect(() => {
    if (!uploadsPaused) return;
    const timer = setTimeout(() => rerender((value) => value + 1), uploadsPausedUntil - Date.now());
    return () => clearTimeout(timer);
  }, [uploadsPaused, uploadsPausedUntil]);
  const blocked = disabled || uploadsPaused;
  const activeUploads = useRef(new Map<string, AbortController>());
  const limit = MEDIA_LIMITS[purpose];
  const propCountDelta = Math.max(0, currentCount - startingCount);
  const totalCount = Math.min(limit.maxFiles, currentCount + Math.max(0, completed - propCountDelta));
  const queuedCount = rows.filter((row) => row.error === null).length;
  const replacementSlot = (purpose === "avatar" || purpose === "cover") && currentCount > 0 && completed === 0 ? 1 : 0;
  const availableCount = Math.max(0, limit.maxFiles - totalCount + replacementSlot - queuedCount);
  const accept = mediaAllowedFormats(purpose).join(",");
  const isImagePurpose = purpose === "avatar" || purpose === "cover" || purpose === "portfolioImage" || purpose === "chatImage" || purpose === "disputeEvidence";

  const startUpload = async (row: UploadRow) => {
    const controller = new AbortController();
    activeUploads.current.set(row.id, controller);
    onBusyChange?.(true);
    setRows((current) => current.map((item) => item.id === row.id ? { ...item, error: null, progress: 0, controller } : item));
    try {
      const media = await backend.media.upload(
        row.file,
        purpose,
        (progress) => setRows((current) => current.map((item) => item.id === row.id ? { ...item, progress } : item)),
        { signal: controller.signal, ...(contextId ? { contextId } : {}) },
      );
      await onUploaded(media, row.file);
      setCompleted((count) => count + 1);
      setRows((current) => current.filter((item) => item.id !== row.id));
    } catch (error) {
      if (isAbortError(error)) {
        setRows((current) => current.filter((item) => item.id !== row.id));
        return;
      }
      const message = toUserMessage(error);
      setRows((current) => current.map((item) => item.id === row.id
        ? { ...item, error: message, controller: null }
        : item));
    } finally {
      activeUploads.current.delete(row.id);
      onBusyChange?.(activeUploads.current.size > 0);
    }
  };

  const addFiles = (files: FileList | File[]) => {
    const selected = Array.from(files);
    if (!selected.length || uploadsPaused) return;
    if (selected.length > availableCount || (!multiple && selected.length > 1)) {
      const message = availableCount === 0
        ? `You've reached the ${PURPOSE_LABELS[purpose]} limit.`
        : `You can add ${availableCount} more ${PURPOSE_LABELS[purpose]}.`;
      setRows((current) => [...current, {
        id: `${Date.now()}-quota`,
        file: selected[0],
        progress: 0,
        error: message,
        controller: null,
      }]);
      return;
    }
    const created = selected.map((file, index) => ({
      id: `${crypto.randomUUID()}-${index}`,
      file,
      progress: 0,
      error: null,
      controller: null,
    }));
    setRows((current) => [...current, ...created]);
    for (const row of created) void startUpload(row);
  };

  const onInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) addFiles(event.target.files);
    event.target.value = "";
  };

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDragging(false);
    if (!blocked && event.dataTransfer.files) addFiles(event.dataTransfer.files);
  };

  const cancel = (row: UploadRow) => {
    row.controller?.abort();
  };

  useEffect(() => () => {
    for (const controller of activeUploads.current.values()) controller.abort();
  }, []);

  return (
    <div className="space-y-3">
      {uploadsPaused && (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-status-warning-soft px-3 py-2 type-body-sm text-status-warning">
          <span>{purpose.startsWith("portfolio") ? UPLOADS_PAUSED_MESSAGE : "Uploads are paused for a moment. Please try again later."}</span>
          <button type="button" className="font-semibold underline underline-offset-2 touch:min-h-11" onClick={serviceStatus.resumeUploads}>
            Try uploads again
          </button>
        </div>
      )}
      <label
        htmlFor={`media-upload-${purpose}`}
        onDragOver={(event) => { event.preventDefault(); if (!blocked) setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`flex items-center justify-center rounded-xl border-dashed text-center ${compact ? "min-h-11 w-fit gap-2 border px-3" : "min-h-28 flex-col gap-2 border-2 p-4"} transition-colors focus-within:ring-2 focus-within:ring-ring ${
          blocked ? "cursor-not-allowed opacity-60" : "cursor-pointer"
        } ${dragging ? "border-brand bg-brand-subtle" : "border-line hover:bg-surface-low"}`}
      >
        <CloudArrowUp size={24} aria-hidden />
        <span className="type-label text-ink">{compact ? "Attach images" : `Drop ${PURPOSE_LABELS[purpose]} here or choose files`}</span>
        {!compact && (
          <span className="type-caption text-ink-secondary">
            {isImagePurpose ? "JPG, PNG or WebP" : "MP4, MOV, WebM, MP3, M4A or WAV"}
          </span>
        )}
        <input
          ref={inputRef}
          id={`media-upload-${purpose}`}
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={blocked}
          onChange={onInputChange}
          className="sr-only"
          aria-label={compact ? `Attach images: choose ${PURPOSE_LABELS[purpose]}` : `Choose ${PURPOSE_LABELS[purpose]}`}
        />
      </label>
      <p className={compact && totalCount === 0 ? "sr-only" : "type-caption text-ink-secondary"} aria-live="polite">
        {totalCount} of {limit.maxFiles} {PURPOSE_LABELS[purpose]}
      </p>
      <div className="space-y-2" aria-live="polite">
        {rows.map((row) => (
          <div key={row.id} className="rounded-lg border border-line p-3">
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0 break-all type-label text-ink">{row.file.name}</span>
              <div className="flex shrink-0 gap-1">
                {row.error && (
                  <Button size="sm" variant="ghost" className="min-h-11" onClick={() => void startUpload(row)} aria-label={`Try again: upload ${row.file.name}`}>
                    <ArrowClockwise aria-hidden /> Try again
                  </Button>
                )}
                {row.controller && (
                  <Button size="icon" variant="ghost" className="min-h-11 min-w-11" onClick={() => cancel(row)} aria-label={`Cancel ${row.file.name}`}>
                    <X aria-hidden />
                  </Button>
                )}
                {row.error && (
                  <Button size="icon" variant="ghost" className="min-h-11 min-w-11" onClick={() => setRows((current) => current.filter((item) => item.id !== row.id))} aria-label={`Remove ${row.file.name}`}>
                    <Trash aria-hidden />
                  </Button>
                )}
              </div>
            </div>
            {row.error ? (
              <p className="mt-1 type-caption text-status-error" role="alert">{row.error}</p>
            ) : (
              <progress className="mt-2 h-2 w-full" max={100} value={row.progress} aria-label={`Uploading ${row.file.name}`} />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}


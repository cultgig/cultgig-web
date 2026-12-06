import type { ArtistSignal } from "@/domain/safety";

/** Plain facts about an artist, in the same quiet style as the other details. Information, not a warning. */
export function ArtistSignals({ signals }: { signals?: ArtistSignal[] }) {
  if (!signals?.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Good to know">
      {signals.map((signal) => (
        <li key={signal.id} className="rounded-full border border-line px-2.5 py-0.5 type-caption text-ink-secondary">{signal.label}</li>
      ))}
    </ul>
  );
}

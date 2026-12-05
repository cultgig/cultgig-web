export function ArtistReply({ name, reply }: { name: string; reply: string }) {
  if (!reply) return null;
  return (
    <div className="mt-3 border-l-2 border-line pl-3">
      <p className="type-label text-ink">Reply from {name}</p>
      <p className="whitespace-pre-wrap type-body-sm text-ink-secondary">{reply}</p>
    </div>
  );
}

import type { AdminChatLine } from "@/services/backend/adminTypes";
import { formatRelative } from "@/utils/format";

export function ChatLines({ lines }: { lines: AdminChatLine[] }) {
  if (!lines.length) return <p className="type-body-sm text-ink-secondary">No messages.</p>;
  return (
    <ol className="space-y-2 type-body-sm">
      {lines.map((line, index) => (
        <li key={`${line.at}-${index}`}>
          <span className="font-semibold text-ink">{line.sender}</span>{" "}
          <span className="type-caption text-ink-secondary">{formatRelative(line.at)}</span>
          <p className="whitespace-pre-wrap break-words text-ink">{line.body}</p>
          {line.original && <p className="whitespace-pre-wrap break-words text-status-error">Typed: {line.original}</p>}
        </li>
      ))}
    </ol>
  );
}

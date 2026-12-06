import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { ArtistCard } from "@/components/marketplace/ArtistCard";
import type { ArtistCardDto } from "@/domain/artistSearch";

/** Past this many cards the grid renders only the rows on screen. */
export const VIRTUALIZE_AFTER = 60;

/** Matches the plain grid's breakpoints: 1 column, 2 from `sm`, 3 from `xl`. */
function columnsFor(width: number): number {
  return width >= 1280 ? 3 : width >= 640 ? 2 : 1;
}

function useColumns(): number {
  const [columns, setColumns] = useState(() => columnsFor(window.innerWidth));
  useEffect(() => {
    const onResize = () => setColumns(columnsFor(window.innerWidth));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  return columns;
}

const ESTIMATED_ROW_HEIGHT = 420;

/** A long result set as rows that mount and unmount while scrolling the page itself (no inner scroller). */
function VirtualGrid({ items }: { items: ArtistCardDto[] }) {
  const listRef = useRef<HTMLDivElement>(null);
  const columns = useColumns();
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => setMargin(listRef.current?.offsetTop ?? 0), [columns]);
  const rows = Math.ceil(items.length / columns);
  const virtualizer = useWindowVirtualizer({ count: rows, estimateSize: () => ESTIMATED_ROW_HEIGHT, overscan: 2, scrollMargin: margin });

  return (
    <div ref={listRef} role="list" aria-label="Artists" style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
      {virtualizer.getVirtualItems().map((row) => (
        <div
          key={row.key}
          ref={virtualizer.measureElement}
          data-index={row.index}
          role="presentation"
          className="absolute left-0 top-0 w-full pb-4"
          style={{ transform: `translateY(${row.start - virtualizer.options.scrollMargin}px)` }}
        >
          <div className="grid gap-4" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {items.slice(row.index * columns, row.index * columns + columns).map((artist) => (
              <div key={artist.id} role="listitem" className="min-w-0">
                <ArtistCard artist={artist} />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function ArtistGrid({ items }: { items: ArtistCardDto[] }) {
  if (items.length > VIRTUALIZE_AFTER) return <VirtualGrid items={items} />;
  return (
    <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Artists">
      {items.map((artist) => (
        <li key={artist.id} className="min-w-0">
          <ArtistCard artist={artist} />
        </li>
      ))}
    </ul>
  );
}

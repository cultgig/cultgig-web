import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fromPriceLabel } from "@/components/marketplace/ArtistCard";
import { categoryLabel } from "@/data/categories";
import type { ArtistCardDto } from "@/domain/artistSearch";
import { useMarketplace } from "@/state/MarketplaceContext";
import { todayDateOnly } from "@/utils/format";

/** Side by side, read-only, from the card data already on screen. Only the date check asks the server. */
export function ComparisonPanel({ artists }: { artists: ArtistCardDto[] }) {
  const { backend } = useMarketplace();
  const [date, setDate] = useState("");
  const checks = useQueries({
    queries: artists.map((artist) => ({
      queryKey: ["marketplace", "compare-availability", artist.slug, date],
      queryFn: () => backend.market.getPublicAvailability(artist.slug, date, date),
      enabled: Boolean(date),
      staleTime: 60_000,
    })),
  });

  const availabilityCell = (index: number): string => {
    if (!date) return "Choose a date";
    const check = checks[index];
    if (check.isPending) return "Checking…";
    if (check.isError) return "Couldn't check";
    return check.data?.dates.find((day) => day.date === date)?.available ? "Available" : "Not available";
  };

  const rows: { label: string; cell: (artist: ArtistCardDto, index: number) => string }[] = [
    { label: "Price from", cell: (a) => fromPriceLabel(a.fromPricePaise).replace(/^From /, "") },
    { label: "Rating", cell: (a) => (a.ratingCount > 0 ? `${a.ratingAvg.toFixed(1)} (${a.ratingCount} ${a.ratingCount === 1 ? "review" : "reviews"})` : "No reviews yet") },
    { label: "Response time", cell: (a) => a.responseLabel },
    { label: "Category", cell: (a) => [categoryLabel(a.primaryCategory), ...a.specialtyChips].join(", ") },
    { label: date ? `Availability on ${date}` : "Availability on a date", cell: (_a, i) => availabilityCell(i) },
  ];

  return (
    <section aria-labelledby="compare-heading" className="space-y-3 rounded-xl border border-line bg-surface p-5">
      <h2 id="compare-heading" className="type-h3 text-ink">Compare {artists.length} artists</h2>
      <div className="max-w-xs space-y-1">
        <Label htmlFor="compare-date">Check a date</Label>
        <Input id="compare-date" type="date" min={todayDateOnly()} value={date} onChange={(event) => setDate(event.target.value)} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] border-collapse text-left type-body-sm">
          <caption className="sr-only">Comparison of the selected saved artists</caption>
          <thead>
            <tr>
              <td className="p-2" />
              {artists.map((artist) => (
                <th key={artist.id} scope="col" className="p-2 type-label text-ink">{artist.displayName}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-t border-line">
                <th scope="row" className="p-2 type-label text-ink-secondary">{row.label}</th>
                {artists.map((artist, index) => (
                  <td key={artist.id} className="p-2 text-ink">{row.cell(artist, index)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

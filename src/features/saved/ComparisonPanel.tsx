import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { fromPriceLabel } from "@/components/marketplace/ArtistCard";
import { categoryLabel } from "@/data/categories";
import type { ArtistCardDto } from "@/domain/artistSearch";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatDate, todayDateOnly } from "@/utils/format";

/** Side by side, read-only, from the card data already on screen. Only the date check asks the server. */
export function ComparisonPanel({ artists }: { artists: ArtistCardDto[] }) {
  const { backend } = useMarketplace();
  const [date, setDate] = useState("");
  // One request for every artist being compared, not one each.
  const slugs = artists.map((artist) => artist.slug);
  const check = useQuery({
    queryKey: ["marketplace", "compare-availability", slugs, date],
    queryFn: () => backend.market.getPublicAvailabilityMany(slugs, date, date),
    enabled: Boolean(date) && slugs.length > 0,
    staleTime: 60_000,
  });

  const availabilityCell = (index: number): string => {
    if (!date) return "Choose a date";
    if (check.isPending) return "Checking…";
    if (check.isError) return "Couldn't check";
    const dates = check.data?.[artists[index]!.slug];
    if (!dates) return "Couldn't check";
    return dates.dates.find((day) => day.date === date)?.available ? "Available" : "Not available";
  };

  const rows: { label: string; cell: (artist: ArtistCardDto, index: number) => string }[] = [
    { label: "Price from", cell: (a) => fromPriceLabel(a.fromPricePaise).replace(/^From /, "") },
    { label: "Rating", cell: (a) => (a.ratingCount > 0 ? `${a.ratingAvg.toFixed(1)} (${a.ratingCount} ${a.ratingCount === 1 ? "review" : "reviews"})` : "No reviews yet") },
    { label: "Response time", cell: (a) => a.responseLabel },
    { label: "Category", cell: (a) => [categoryLabel(a.primaryCategory), ...a.specialtyChips].join(", ") },
    { label: date ? `Availability on ${formatDate(date)}` : "Availability on a date", cell: (_a, i) => availabilityCell(i) },
  ];

  return (
    <section aria-labelledby="compare-heading" className="space-y-3 rounded-xl border border-line bg-surface p-5">
      <h2 id="compare-heading" className="type-h3 text-ink">Compare {artists.length} artists</h2>
      <div className="max-w-xs space-y-1">
        <Label htmlFor="compare-date">Check a date</Label>
        <Input id="compare-date" type="date" min={todayDateOnly()} value={date} onChange={(event) => setDate(event.target.value)} />
      </div>
      {/* Phones get one card per artist; the table is for wider screens. */}
      <ul className="space-y-3 md:hidden">
        {artists.map((artist, index) => (
          <li key={artist.id} className="rounded-xl border border-line p-4">
            <p className="type-h4 text-ink">{artist.displayName}</p>
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 type-body-sm">
              {rows.map((row) => (
                <div key={row.label} className="col-span-2 grid grid-cols-subgrid">
                  <dt className="text-ink-secondary">{row.label}</dt>
                  <dd className="text-ink">{row.cell(artist, index)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-left type-body-sm">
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

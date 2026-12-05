import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Link } from "@/lib/router";
import type { Backend } from "@/services/backend";
import { useMarketplace } from "@/state/MarketplaceContext";
import { AdminData, AdminShell, TableCard, useAdminQueue } from "./shared";

const read = (backend: Backend, after?: string) => backend.admin.listHeldArtists(after);

export default function AdminArtistsPage() {
  const { run } = useMarketplace();
  const state = useAdminQueue(read);
  const set = (artistUserId: string, action: "suspend" | "restore") =>
    run((b) => b.admin.setArtistHold(artistUserId, action), { success: "Saved" }).then(state.load);

  return (
    <AdminShell title="Paused artists">
      <AdminData {...state}>
        {(page) => (
          <TableCard label="Paused and suspended artists" empty={!page.items.length}>
            <Table>
              <TableHeader><TableRow><TableHead>Artist</TableHead><TableHead>Status</TableHead><TableHead>Strikes (all time)</TableHead><TableHead>Action</TableHead></TableRow></TableHeader>
              <TableBody>
                {page.items.map((artist) => (
                  <TableRow key={artist.artistUserId}>
                    <TableCell><Link to={`/artists/${artist.slug}`} className="text-brand underline">{artist.name}</Link></TableCell>
                    <TableCell>{artist.status}{artist.status === "paused" && (artist.staffHold ? " (held for review)" : " (by the artist)")}</TableCell>
                    <TableCell>{artist.strikes}</TableCell>
                    <TableCell className="space-x-2">
                      {(artist.staffHold || artist.status === "suspended") && (
                        <ConfirmDialog trigger={<Button size="sm">Restore</Button>} title={`Restore ${artist.name}?`} description={<p>They can publish their profile again.</p>} confirmLabel="Restore" onConfirm={() => set(artist.artistUserId, "restore")} />
                      )}
                      {artist.status !== "suspended" && (
                        <ConfirmDialog trigger={<Button size="sm" variant="outline">Suspend</Button>} title={`Suspend ${artist.name}?`} description={<p>Their profile stays hidden until you restore it.</p>} confirmLabel="Suspend" destructive onConfirm={() => set(artist.artistUserId, "suspend")} />
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        )}
      </AdminData>
      {state.pager}
    </AdminShell>
  );
}

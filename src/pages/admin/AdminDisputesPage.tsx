import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatPaise } from "@/domain/money";
import { Link } from "@/lib/router";
import type { Backend } from "@/services/backend";
import { formatDate } from "@/utils/format";
import { AdminData, AdminShell, TableCard, useAdminQueue } from "./shared";

const read = (backend: Backend, after?: string) => backend.admin.listDisputes(after);

export default function AdminDisputesPage() {
  const state = useAdminQueue(read);
  return (
    <AdminShell title="Disputes">
      <AdminData {...state}>
        {(page) => (
          <TableCard label="Open disputes" empty={!page.items.length}>
            <Table>
              <TableHeader><TableRow><TableHead>Event</TableHead><TableHead>Artist</TableHead><TableHead>Client</TableHead><TableHead>Agreed</TableHead><TableHead>Problem</TableHead></TableRow></TableHeader>
              <TableBody>
                {page.items.map((item) => (
                  <TableRow key={item.bookingId}>
                    <TableCell className="whitespace-nowrap">{formatDate(item.eventDate)}</TableCell>
                    <TableCell>{item.artistName}</TableCell>
                    <TableCell>{item.clientName}</TableCell>
                    <TableCell className="tabular-nums">{formatPaise(item.agreedPaise)}</TableCell>
                    <TableCell><Link to={`/admin/disputes/${item.bookingId}`} className="text-brand underline">{item.reason}</Link></TableCell>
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

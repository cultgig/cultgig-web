import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { NoticeBanner } from "@/components/shared/NoticeBanner";
import { Link } from "@/lib/router";
import type { AdminSupportTicket } from "@/services/backend/adminTypes";
import type { Backend } from "@/services/backend";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatRelative } from "@/utils/format";
import { AdminData, AdminShell, TableCard, useAdminQueue } from "./shared";

const CATEGORY: Record<string, string> = { payment: "Payment", booking: "Booking", artist_issue: "Artist or client", account: "Account", bug: "Bug", other: "Other" };
const NEXT: Record<AdminSupportTicket["status"], { label: string; status: AdminSupportTicket["status"] }> = {
  open: { label: "Start", status: "in_progress" },
  in_progress: { label: "Mark resolved", status: "resolved" },
  resolved: { label: "Reopen", status: "open" },
};

export default function AdminSupportPage() {
  const { run } = useMarketplace();
  const [status, setStatus] = useState<AdminSupportTicket["status"] | undefined>(undefined);
  const state = useAdminQueue(useCallback((backend: Backend, after?: string) => backend.admin.listSupportTickets(status, after), [status]));
  const move = (ticket: AdminSupportTicket) => void run((b) => b.admin.setSupportTicketStatus(ticket.ticketId, NEXT[ticket.status].status), { success: "Updated" }).then(state.load);

  return (
    <AdminShell title="Support requests">
      <NoticeBanner title="Reply by email">
        There is no in-app ticket chat. Email the address in the "From" column, quote the reference, then mark the request resolved here.
      </NoticeBanner>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
        {([[undefined, "Open and in progress"], ["resolved", "Resolved"]] as const).map(([value, label]) => (
          <Button key={label} size="sm" variant={status === value ? "default" : "outline"} aria-pressed={status === value} onClick={() => setStatus(value)}>{label}</Button>
        ))}
      </div>
      <AdminData {...state}>
        {(page) => (
          <TableCard label="support requests" empty={!page.items.length}>
            <Table>
              <TableHeader><TableRow><TableHead>When</TableHead><TableHead>From</TableHead><TableHead>About</TableHead><TableHead>Message</TableHead><TableHead>Status</TableHead><TableHead>Action</TableHead></TableRow></TableHeader>
              <TableBody>
                {page.items.map((ticket) => (
                  <TableRow key={ticket.ticketId}>
                    <TableCell className="whitespace-nowrap">{formatRelative(ticket.at)}</TableCell>
                    <TableCell>
                      {ticket.userName}
                      <a href={`mailto:${ticket.userEmail}?subject=${encodeURIComponent(`Re: ${ticket.subject} (${ticket.ticketId.slice(-6).toUpperCase()})`)}`} className="block text-brand underline">{ticket.userEmail}</a>
                      <span className="type-caption text-ink-secondary">{ticket.role}</span>
                    </TableCell>
                    <TableCell>
                      {CATEGORY[ticket.category] ?? ticket.category}
                      {ticket.bookingId && <Link to={`/admin/disputes/${ticket.bookingId}`} className="block text-brand underline">Booking</Link>}
                    </TableCell>
                    <TableCell className="max-w-md whitespace-pre-wrap">
                      <strong className="block text-ink">{ticket.subject}</strong>
                      {ticket.message}
                      {ticket.masked && <span className="mt-1 block type-caption text-ink-secondary">Contact details were hidden in this message.</span>}
                      <code className="mt-1 block type-caption text-ink-secondary">{ticket.ticketId.slice(-6).toUpperCase()}</code>
                    </TableCell>
                    <TableCell>{ticket.status.replace("_", " ")}</TableCell>
                    <TableCell><Button size="sm" variant="outline" onClick={() => move(ticket)}>{NEXT[ticket.status].label}</Button></TableCell>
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

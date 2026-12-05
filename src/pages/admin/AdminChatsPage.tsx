import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SectionCard } from "@/components/shared/primitives";
import type { Backend } from "@/services/backend";
import type { AdminChatLine } from "@/services/backend/adminTypes";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatRelative } from "@/utils/format";
import { ChatLines } from "./ChatLines";
import { AdminData, AdminShell, TableCard, useAdminQueue } from "./shared";

const read = (backend: Backend, after?: string) => backend.admin.listChatFlags(after);

export default function AdminChatsPage() {
  const { run } = useMarketplace();
  const state = useAdminQueue(read);
  const [open, setOpen] = useState<{ name: string; lines: AdminChatLine[] } | null>(null);

  const view = async (flagId: string, name: string) => {
    const lines = await run((b) => b.admin.getChatFlag(flagId));
    if (lines) setOpen({ name, lines });
  };

  return (
    <AdminShell title="Flagged chats">
      <AdminData {...state}>
        {(page) => (
          <TableCard label="Flagged chats" empty={!page.items.length}>
            <Table>
              <TableHeader><TableRow><TableHead>When</TableHead><TableHead>Person</TableHead><TableHead>Masked messages</TableHead><TableHead>Action</TableHead></TableRow></TableHeader>
              <TableBody>
                {page.items.map((flag) => (
                  <TableRow key={flag.flagId}>
                    <TableCell>{formatRelative(flag.at)}</TableCell>
                    <TableCell>{flag.userName}</TableCell>
                    <TableCell>{flag.strikeCount}</TableCell>
                    <TableCell className="space-x-2">
                      <Button size="sm" variant="outline" onClick={() => void view(flag.flagId, flag.userName)}>View their messages (recorded)</Button>
                      <Button size="sm" onClick={() => void run((b) => b.admin.resolveChatFlag(flag.flagId), { success: "Marked reviewed" }).then(state.load)}>Reviewed</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        )}
      </AdminData>
      {state.pager}
      {open && <SectionCard title={`Messages from ${open.name}`}><ChatLines lines={open.lines} /></SectionCard>}
    </AdminShell>
  );
}

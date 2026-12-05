import { useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Link } from "@/lib/router";
import type { Backend } from "@/services/backend";
import { useMarketplace } from "@/state/MarketplaceContext";
import { formatRelative } from "@/utils/format";
import { AdminData, AdminShell, TableCard, useAdminQueue } from "./shared";

function Queue({ queue, title }: { queue: "reports" | "tattoo"; title: string }) {
  const { run } = useMarketplace();
  const state = useAdminQueue(useCallback((backend: Backend, after?: string) => backend.admin.listReports(queue, after), [queue]));
  const act = (action: (backend: Backend) => Promise<unknown>, success: string) => void run(action, { success }).then(state.load);

  return (
    <section className="space-y-3">
      <h2 className="type-h3 text-ink-strong">{title}</h2>
      <AdminData {...state}>
        {(page) => (
          <TableCard label={title} empty={!page.items.length}>
            <Table>
              <TableHeader><TableRow><TableHead>When</TableHead><TableHead>From</TableHead><TableHead>About</TableHead><TableHead>Details</TableHead><TableHead>Action</TableHead></TableRow></TableHeader>
              <TableBody>
                {page.items.map((report) => (
                  <TableRow key={report.reportId}>
                    <TableCell className="whitespace-nowrap">{formatRelative(report.at)}</TableCell>
                    <TableCell>{report.reporterName}</TableCell>
                    <TableCell>
                      {report.artistSlug ? <Link to={`/artists/${report.artistSlug}`} className="text-brand underline">{report.artistName}</Link>
                        : report.targetType === "booking" ? <Link to={`/admin/disputes/${report.targetId}`} className="text-brand underline">Booking</Link>
                          : report.review ? `Review, ${report.review.rating}/5`
                            : report.message ? `Message from ${report.message.senderName}`
                              : report.userName ?? `${report.targetType} ${report.targetId}`}
                    </TableCell>
                    <TableCell className="max-w-md whitespace-pre-wrap">
                      {report.reason}: {report.details}
                      {report.message && <p className="mt-1 text-ink-secondary">Message: {report.message.body}</p>}
                      {report.review && <p className="mt-1 text-ink-secondary">Review: {report.review.text || "(no text)"}</p>}
                      {report.review?.reply && <p className="text-ink-secondary">Reply: {report.review.reply}</p>}
                    </TableCell>
                    <TableCell>
                      {queue === "tattoo" ? (
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => act((b) => b.admin.reviewTattooProfile(report.reportId, true), "Approved")}>Approve</Button>
                          <Button size="sm" variant="outline" onClick={() => act((b) => b.admin.reviewTattooProfile(report.reportId, false), "Profile paused")}>Reject and pause</Button>
                        </div>
                      ) : report.review ? (
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => act((b) => b.admin.decideReview(report.reportId, false), "Review kept")}>Keep review</Button>
                          <Button size="sm" variant="outline" onClick={() => act((b) => b.admin.decideReview(report.reportId, true), "Review hidden")}>Hide review</Button>
                        </div>
                      ) : (
                        <Button size="sm" variant="outline" onClick={() => act((b) => b.admin.resolveReport(report.reportId), "Closed")}>Close</Button>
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
    </section>
  );
}

export default function AdminReportsPage() {
  return (
    <AdminShell title="Reports">
      <Queue queue="reports" title="Open reports" />
      <Queue queue="tattoo" title="Tattoo profile reviews" />
    </AdminShell>
  );
}

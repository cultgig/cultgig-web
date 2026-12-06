import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shared/primitives";
import { ErrorState, ListSkeleton } from "@/components/shared/states";
import { toUserMessage } from "@/domain/errors";
import { usePageMeta } from "@/hooks/usePageMeta";
import { Link, useRouter } from "@/lib/router";
import { cn } from "@/lib/utils";
import type { AdminPage } from "@/services/backend/adminTypes";
import type { Backend } from "@/services/backend";
import { useMarketplace } from "@/state/MarketplaceContext";

const NAV = [
  { to: "/admin", label: "Quotas" },
  { to: "/admin/payouts", label: "Payouts" },
  { to: "/admin/disputes", label: "Disputes" },
  { to: "/admin/reports", label: "Reports" },
  { to: "/admin/support", label: "Support" },
  { to: "/admin/chats", label: "Flagged chats" },
  { to: "/admin/artists", label: "Paused artists" },
];

/** Plain staff pages. The server decides who may read or change anything. */
export function AdminShell({ title, children }: { title: string; children: ReactNode }) {
  usePageMeta(`Staff: ${title}`);
  const { pathname } = useRouter();
  return (
    <div className="page-container space-y-6 py-8">
      <nav aria-label="Staff" className="flex flex-wrap gap-1">
        {NAV.map((item) => {
          const current = item.to === "/admin" ? pathname === item.to : pathname.startsWith(item.to);
          return (
            <Link key={item.to} to={item.to} aria-current={current ? "page" : undefined} className={cn("rounded-lg px-3 py-2 type-label", current ? "bg-brand-subtle text-ink-strong" : "text-ink-secondary hover:bg-surface-low")}>
              {item.label}
            </Link>
          );
        })}
      </nav>
      <PageHeader title={title} />
      {children}
    </div>
  );
}

export function useAdminData<T>(read: (backend: Backend) => Promise<T>) {
  const { backend } = useMarketplace();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    setError("");
    read(backend).then(setData, (failure) => setError(toUserMessage(failure)));
  }, [backend, read]);
  useEffect(load, [load]);
  return { data, error, load };
}

export function AdminData<T>({ data, error, load, children }: { data: T | null; error: string; load: () => void; children: (data: T) => ReactNode }) {
  if (error) return <ErrorState description={error} onRetry={load} />;
  if (data === null) return <ListSkeleton count={3} />;
  return <>{children(data)}</>;
}

/** A cursor-paged queue with "Next" and "Back to start". */
export function useAdminQueue<T>(read: (backend: Backend, after?: string) => Promise<AdminPage<T>>) {
  const [after, setAfter] = useState<string | undefined>(undefined);
  const page = useAdminData(useCallback((backend: Backend) => read(backend, after), [read, after]));
  const pager = (
    <div className="flex gap-2">
      {after && <Button variant="ghost" onClick={() => setAfter(undefined)}>Back to start</Button>}
      {page.data?.nextCursor && <Button variant="outline" onClick={() => setAfter(page.data!.nextCursor!)}>Next page</Button>}
    </div>
  );
  return { ...page, pager };
}

export function TableCard({ label, empty, children }: { label: string; empty: boolean; children: ReactNode }) {
  if (empty) return <p className="rounded-xl border border-line bg-surface p-5 type-body-sm text-ink-secondary">Nothing in {label.toLowerCase()}.</p>;
  return <div className="overflow-x-auto rounded-xl border border-line bg-surface" role="region" aria-label={label} tabIndex={0}>{children}</div>;
}

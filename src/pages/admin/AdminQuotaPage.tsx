import { DefinitionList, SectionCard } from "@/components/shared/primitives";
import type { Backend } from "@/services/backend";
import { formatDate, formatRelative } from "@/utils/format";
import { AdminData, AdminShell, useAdminData } from "./shared";

const read = (backend: Backend) => backend.admin.getQuota();
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export default function AdminQuotaPage() {
  const state = useAdminData(read);
  return (
    <AdminShell title="Quotas">
      <AdminData {...state}>
        {(quota) => (
          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Warnings" className="lg:col-span-2">
              {quota.warnings.length ? (
                <ul className="space-y-1">
                  {quota.warnings.map((warning) => <li key={warning.code} className="type-body text-status-warning">{warning.message}</li>)}
                </ul>
              ) : <p className="type-body-sm text-ink-secondary">Everything is inside the free-plan limits.</p>}
            </SectionCard>
            <SectionCard title="Emails today">
              <p className="type-body text-ink">{quota.email.count} of {quota.email.limit} ({quota.email.day}, IST)</p>
            </SectionCard>
            <SectionCard title="Database size">
              {quota.database ? (
                <DefinitionList items={[
                  { label: "Data", value: megabytes(quota.database.dataBytes) },
                  { label: "Indexes", value: megabytes(quota.database.indexBytes) },
                  { label: "Storage", value: megabytes(quota.database.storageBytes) },
                ]} />
              ) : <p className="type-body-sm text-ink-secondary">The database didn't report its size.</p>}
            </SectionCard>
            <SectionCard title="Cloudinary usage">
              {quota.media?.length ? (
                <DefinitionList items={quota.media.map((item) => ({
                  label: item.name,
                  value: `${item.used.toLocaleString("en-IN")}${item.limit ? ` of ${item.limit.toLocaleString("en-IN")}` : ""}${item.usedPercent === null ? "" : ` (${item.usedPercent}%)`}`,
                }))} />
              ) : <p className="type-body-sm text-ink-secondary">Not available. Check the Cloudinary console.</p>}
            </SectionCard>
            <SectionCard title="Last job run">
              {quota.lastJobRun ? (
                <>
                  <p className="mb-2 type-body-sm text-ink-secondary">{formatDate(quota.lastJobRun.ranAt)}, {formatRelative(quota.lastJobRun.ranAt)}</p>
                  <DefinitionList items={Object.entries(quota.lastJobRun.summary).map(([label, value]) => ({ label, value: String(value) }))} />
                </>
              ) : <p className="type-body-sm text-status-error">The jobs have never run. See docs/CRON_SETUP.md.</p>}
            </SectionCard>
          </div>
        )}
      </AdminData>
    </AdminShell>
  );
}

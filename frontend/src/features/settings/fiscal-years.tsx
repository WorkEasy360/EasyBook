import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { StatusBadge, type StatusMeta } from "@/components/ui/status-badge";
import { DocumentAction } from "@/features/shared/document-action";
import { serverApi, tryServer } from "@/lib/api/server";
import { PERMISSIONS, roleHasPermission } from "@/lib/authz/permissions";
import { formatDate, todayInZone } from "@/lib/datetime";
import type { FiscalYear } from "@/types/api/accounting";

/** accounts.FiscalYear.is_closed, shown as a status. */
const FISCAL_YEAR_STATUS: Record<"open" | "closed", StatusMeta> = {
  open: { label: "Open", tone: "info" },
  closed: { label: "Closed", tone: "neutral" },
};

/**
 * The organization's fiscal years, with closing and reopening
 * (POST accounting/fiscal-years/{id}/close/ and /reopen/).
 *
 * A closed year refuses every posting dated inside it — invoices, bills,
 * payments, journals — because all of them post through the one ledger
 * engine. Only a year that has ended can be closed (the backend refuses the
 * current one: `fiscal_year_not_ended`); reopening is owner-only and needs a
 * reason, which is kept in the audit trail.
 */
export async function FiscalYearsCard({ role, timeZone }: { role: string | null; timeZone: string }) {
  if (!roleHasPermission(role, PERMISSIONS.VIEW_ACCOUNTING)) return null;
  const canClose = roleHasPermission(role, PERMISSIONS.MANAGE_ACCOUNTING);
  const canReopen = roleHasPermission(role, PERMISSIONS.MANAGE_ORGANIZATION);
  const loaded = await tryServer(() => serverApi.list<FiscalYear>("accounting/fiscal-years", { query: { page_size: 200 } }));
  const today = todayInZone(timeZone);

  return (
    <Card>
      <CardHeader
        title="Fiscal years"
        description="Close a year once its books are final: nothing dated inside a closed year can be posted."
      />
      <CardBody>
        {!loaded.ok ? (
          <p role="alert" className="text-sm text-danger-700">
            Fiscal years could not be loaded.
          </p>
        ) : loaded.data.results.length === 0 ? (
          <p className="text-sm text-ink-600">No fiscal years yet.</p>
        ) : (
          <table className="w-full text-sm" aria-label="Fiscal years">
            <thead>
              <tr className="text-left text-xs text-ink-500">
                <th scope="col" className="py-2 font-medium">
                  Period
                </th>
                <th scope="col" className="py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="py-2 text-right font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {loaded.data.results.map((year) => {
                const period = `${formatDate(year.start_date)} – ${formatDate(year.end_date)}`;
                const ended = year.end_date < today;
                return (
                  <tr key={year.id}>
                    <td className="py-2 text-ink-900">{period}</td>
                    <td className="py-2">
                      <StatusBadge status={year.is_closed ? "closed" : "open"} map={FISCAL_YEAR_STATUS} />
                    </td>
                    <td className="py-2 text-right">
                      {!year.is_closed && canClose && ended ? (
                        <DocumentAction
                          resource="accounting/fiscal-years"
                          id={year.id}
                          action="close"
                          label="Close"
                          variant="secondary"
                          size="sm"
                          confirmTitle={`Close ${period}?`}
                          confirmMessage="Nothing dated inside this fiscal year can be posted while it is closed. Posted entries stay as they are."
                          confirmLabel="Close fiscal year"
                          successTitle="Fiscal year closed"
                        />
                      ) : null}
                      {year.is_closed && canReopen ? (
                        <DocumentAction
                          resource="accounting/fiscal-years"
                          id={year.id}
                          action="reopen"
                          label="Reopen"
                          variant="secondary"
                          size="sm"
                          confirmTitle={`Reopen ${period}?`}
                          confirmMessage="Postings dated inside this fiscal year will be accepted again, which can change figures already reported or filed."
                          confirmLabel="Reopen fiscal year"
                          reason={{ label: "Reason for reopening", required: true }}
                          successTitle="Fiscal year reopened"
                        />
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </CardBody>
    </Card>
  );
}

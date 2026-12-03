import { Suspense } from "react";
import { Section } from "@/components/ui/detail";
import { ErrorState } from "@/components/ui/states";
import { serverApi, tryServer } from "@/lib/api/server";
import { referenceOf } from "@/lib/api/errors";
import { formatDateTime } from "@/lib/datetime";
import type { AuditEntry, AuditedObjectType } from "@/types/api/audit";
import { auditActionLabel, auditChangeLines } from "./audit-history-format";

/**
 * "History": the audit trail of one document, from GET audit/history/
 * (backend/audit/api/views.py), oldest first. Read-only — the trail is
 * append-only on the server. Streams in after the page (Suspense), so a slow
 * history never holds the document itself back.
 *
 * The caller renders this only where the member can already read the
 * document; the server checks the same permission again.
 */

const LIMIT = 100;

interface AuditHistoryProps {
  objectType: AuditedObjectType;
  objectId: string;
  timeZone: string;
}

export function AuditHistory(props: AuditHistoryProps) {
  return (
    <Section title="History" description="Every recorded change to this record, oldest first. It cannot be edited.">
      <Suspense
        fallback={
          <p className="text-sm text-ink-500" role="status">
            Loading history…
          </p>
        }
      >
        <AuditHistoryList {...props} />
      </Suspense>
    </Section>
  );
}

async function AuditHistoryList({ objectType, objectId, timeZone }: AuditHistoryProps) {
  const result = await tryServer(() =>
    serverApi.list<AuditEntry>("audit/history", {
      query: { object_type: objectType, object_id: objectId, page_size: LIMIT },
    }),
  );
  if (!result.ok) {
    return (
      <ErrorState compact title="Could not load the history" message={result.error.message} reference={referenceOf(result.error)} />
    );
  }

  const entries = result.data.results;
  if (entries.length === 0) {
    return <p className="text-sm text-ink-500">No changes have been recorded for this record.</p>;
  }

  return (
    <div className="rounded-lg border border-ink-200 bg-white">
      <ol aria-label="History" className="divide-y divide-ink-100">
        {entries.map((entry) => {
          const lines = auditChangeLines(entry.changes);
          return (
            <li key={entry.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:gap-4">
              <time
                dateTime={entry.created_at}
                className="shrink-0 text-xs text-ink-500 tabular sm:w-44 sm:pt-0.5"
              >
                {formatDateTime(entry.created_at, { timeZone })}
              </time>
              <div className="min-w-0">
                <p className="text-sm text-ink-900">
                  <span className="font-medium">{auditActionLabel(entry.action)}</span>
                  <span className="text-ink-500"> by {entry.actor?.name ?? "the system"}</span>
                </p>
                {lines.length > 0 ? (
                  <ul className="mt-0.5 text-xs break-words text-ink-600">
                    {lines.map((line, index) => (
                      <li key={index}>{line}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {result.data.next ? (
        <p className="border-t border-ink-100 px-4 py-2 text-xs text-ink-500">Showing the first {LIMIT} changes.</p>
      ) : null}
    </div>
  );
}

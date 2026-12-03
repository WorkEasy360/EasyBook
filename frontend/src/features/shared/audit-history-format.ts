import type { AuditAction, AuditEntry } from "@/types/api/audit";

/**
 * Plain-text description of an audit entry. The backend records `changes` as
 * free-form JSON per service, so this only labels it: values are shown as the
 * server stored them (money stays the decimal string it was recorded as).
 */

const ACTION_LABELS: Record<AuditAction, string> = {
  create: "Created",
  update: "Updated",
  delete: "Deleted",
  post: "Posted",
  reverse: "Reversed",
};

export function auditActionLabel(action: string): string {
  return ACTION_LABELS[action as AuditAction] ?? humanize(action);
}

/** "invoice_number" → "Invoice number". */
export function humanize(key: string): string {
  const words = key.replace(/_/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

function isTransition(value: unknown): value is { from: unknown; to: unknown } {
  return typeof value === "object" && value !== null && "from" in value && "to" in value;
}

function text(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  // A bare lowercase identifier ("partially_paid") is an enum value: label it. Anything else as recorded.
  if (typeof value === "string") return /^[a-z]+(_[a-z]+)*$/.test(value) ? humanize(value) : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) return value.map(text).join(", ");
  return JSON.stringify(value);
}

/** One "Label: value" line per recorded change; a {from, to} pair reads as "from → to". */
export function auditChangeLines(changes: AuditEntry["changes"]): string[] {
  return Object.entries(changes ?? {}).map(([key, value]) =>
    isTransition(value) ? `${humanize(key)}: ${text(value.from)} → ${text(value.to)}` : `${humanize(key)}: ${text(value)}`,
  );
}

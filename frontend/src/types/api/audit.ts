import type { DateTimeString, UUID } from "@/lib/api/types";

/** audit.AuditLog actions (backend/audit/models.py :: AuditLog.Action). */
export type AuditAction = "create" | "update" | "delete" | "post" | "reverse";

/**
 * GET audit/history/?object_type=&object_id= (backend/audit/api/views.py).
 * One document's trail, oldest first. `changes` is whatever the service that
 * made the change recorded — free-form JSON, shown as text, never as HTML.
 */
export interface AuditEntry {
  id: UUID;
  action: AuditAction;
  object_type: string;
  object_id: string;
  changes: Record<string, unknown>;
  /** null for a system action (a scheduled task or automation). */
  actor: { id: UUID; name: string } | null;
  request_id: string;
  created_at: DateTimeString;
}

/** The document types the history endpoint serves (HISTORY_VIEW_PERMISSIONS). */
export type AuditedObjectType =
  | "sales.Customer"
  | "sales.Quote"
  | "sales.SalesOrder"
  | "sales.DeliveryChallan"
  | "sales.Invoice"
  | "sales.CustomerOpeningBalance"
  | "sales.CreditNote"
  | "sales.CustomerPayment"
  | "sales.CustomerRefund"
  | "sales.RecurringInvoiceTemplate"
  | "purchases.Vendor"
  | "purchases.PurchaseOrder"
  | "purchases.GoodsReceipt"
  | "purchases.Bill"
  | "purchases.VendorOpeningBalance"
  | "purchases.Expense"
  | "purchases.VendorPayment"
  | "purchases.VendorCredit"
  | "purchases.RecurringBillTemplate"
  | "purchases.RecurringExpenseTemplate";

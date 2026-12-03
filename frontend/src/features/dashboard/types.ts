import type { DateString, DecimalString } from "@/lib/api/types";

/**
 * The dashboard endpoints (backend/reports/api/views.py, selectors/dashboard.py).
 * Money is a decimal string; `change_percent` is null when the previous
 * period was zero (a change "from nothing" has no percentage).
 */

export interface Period {
  from_date: DateString;
  to_date: DateString;
}

export interface Change {
  amount: DecimalString;
  previous: DecimalString;
  change_percent: DecimalString | null;
}

export interface DuePosition {
  amount: DecimalString;
  count: number;
  current_amount: DecimalString;
  current_count: number;
  overdue_amount: DecimalString;
  overdue_count: number;
}

export interface ChecklistStep {
  key: "business" | "tax" | "items" | "opening_balances" | "invoice_template";
  label: string;
  done: boolean;
  available: boolean;
}

export interface LowStockRow {
  item_id: string;
  item_name: string;
  item_sku: string;
  on_hand: DecimalString;
  reorder_level: DecimalString;
}

export type TransactionType =
  | "invoice"
  | "credit_note"
  | "payment_received"
  | "bill"
  | "vendor_credit"
  | "expense"
  | "payment_made";

export interface RecentTransaction {
  type: TransactionType;
  id: string;
  number: string;
  party: string;
  amount: DecimalString;
  date: DateString;
  /** Whether money moved: an invoice or a bill is a claim, never cash. */
  direction: "in" | "out" | "none";
}

export interface GstPosition {
  period: Period;
  output_tax: DecimalString;
  input_tax: DecimalString;
  net_before_set_off: DecimalString;
  position: "payable" | "credit" | "nil";
}

export interface BusinessSummary {
  period: Period;
  comparison_period: Period;
  as_of_date: DateString;
  currency: string;
  kpis: {
    sales: Change;
    expenses: Change;
    net_profit: Change;
    receivables: DuePosition;
    payables: DuePosition;
    cash_and_bank: { amount: DecimalString; account_count: number; configured: boolean };
  };
  monthly: Array<{ month: string; sales: DecimalString; expenses: DecimalString }>;
  setup_checklist: ChecklistStep[];
  low_stock: { enabled: boolean; count: number; items: LowStockRow[] } | null;
  recent_transactions: RecentTransaction[];
  gst: GstPosition | null;
}

export type PaymentState = "paid" | "part_paid" | "unpaid" | "overdue";

export interface InvoiceRow {
  id: string;
  invoice_number: string;
  customer_id: string;
  customer_name: string;
  invoice_date: DateString;
  due_date: DateString;
  total: DecimalString;
  received: DecimalString;
  credited: DecimalString;
  balance: DecimalString;
  status: string;
  payment_state: PaymentState;
}

export interface RecurringProfile {
  id: string;
  customer_id: string;
  customer_name: string;
  frequency: string;
  next_run_at: DateString;
  end_date: DateString | null;
  is_active: boolean;
}

export interface TopCustomer {
  customer_id: string;
  customer_name: string;
  invoice_count: number;
  total_sales: DecimalString;
  outstanding: DecimalString;
}

export interface SalesOverview {
  period: Period;
  comparison_period: Period;
  as_of_date: DateString;
  currency: string;
  kpis: {
    total_sales: Change;
    invoices: { count: number; paid_count: number; pending_count: number };
    amount_received: Change;
    outstanding: { amount: DecimalString; count: number };
    overdue: { amount: DecimalString; count: number };
  };
  monthly: Array<{ month: string; sales: DecimalString; collections: DecimalString }>;
  invoice_status: {
    total: number;
    states: Record<PaymentState, { count: number; amount: DecimalString }>;
    draft_count: number;
    void_count: number;
  };
  recent_invoices: InvoiceRow[];
  overdue_invoices: InvoiceRow[];
  recurring_invoices: RecurringProfile[] | null;
  top_customers: TopCustomer[];
}

export interface BillRow {
  id: string;
  bill_number: string;
  vendor_bill_number: string;
  vendor_id: string;
  vendor_name: string;
  bill_date: DateString;
  due_date: DateString;
  total: DecimalString;
  paid: DecimalString;
  balance: DecimalString;
  status: string;
  payment_state: PaymentState;
}

export interface ExpenseRow {
  id: string;
  expense_number: string;
  expense_date: DateString;
  vendor_name: string;
  category: string;
  description: string;
  total: DecimalString;
}

export interface PurchasesOverview {
  period: Period;
  comparison_period: Period;
  as_of_date: DateString;
  currency: string;
  kpis: {
    total_purchases: Change;
    total_expenses: Change | null;
    outstanding_bills: { amount: DecimalString; count: number };
    overdue_bills: { amount: DecimalString; count: number };
    payments_made: Change | null;
  };
  monthly: Array<{ month: string; purchases: DecimalString; expenses: DecimalString | null }>;
  recent_bills: BillRow[];
  recent_expenses: ExpenseRow[] | null;
}

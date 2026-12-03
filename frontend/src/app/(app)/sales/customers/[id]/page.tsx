import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { PageBody, DetailList, Section } from "@/components/ui/detail";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Money } from "@/components/ui/money";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { DataTable, type Column } from "@/components/ui/data-table";
import { LinkButton } from "@/components/ui/link-button";
import {
  CREDIT_NOTE_STATUS,
  INVOICE_STATUS,
  PAYMENT_METHOD_LABELS,
  OPENING_BALANCE_STATUS,
  StatusBadge,
} from "@/components/ui/status-badge";
import { ErrorState, ForbiddenState } from "@/components/ui/states";
import { serverApi, tryServer } from "@/lib/api/server";
import { requireSession } from "@/lib/auth/context";
import { PERMISSIONS, roleHasPermission } from "@/lib/authz/permissions";
import { ApiError, referenceOf } from "@/lib/api/errors";
import { formatDate } from "@/lib/datetime";
import type { Address, CreditNote, Customer, CustomerOpeningBalance, CustomerPayment, Invoice } from "@/types/api/sales";
import type { CustomerStatement } from "@/types/api/reports";
import type { Paginated } from "@/lib/api/types";
import { AuditHistory } from "@/features/shared/audit-history";

export const metadata: Metadata = { title: "Customer" };

export default async function CustomerDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await requireSession();
  const { id } = await params;

  if (!roleHasPermission(session.role, PERMISSIONS.VIEW_CUSTOMERS)) {
    return (
      <>
        <PageHeader title="Customer" />
        <ForbiddenState resource="customers" />
      </>
    );
  }

  const canManage = roleHasPermission(session.role, PERMISSIONS.MANAGE_CUSTOMERS);
  const canViewInvoices = roleHasPermission(session.role, PERMISSIONS.VIEW_INVOICES);
  const canViewPayments = roleHasPermission(session.role, PERMISSIONS.VIEW_PAYMENTS);
  const canViewCreditNotes = roleHasPermission(session.role, PERMISSIONS.VIEW_CREDIT_NOTES);
  // The statement lists all three document kinds, so it needs all three grants (the API checks the same).
  const canViewStatement = canViewInvoices && canViewPayments && canViewCreditNotes;
  const forbidden = Promise.resolve({ ok: false as const, error: new Error("forbidden") });

  /*
   * Fetched in parallel, not in sequence: the invoice list does not depend on
   * the customer, and awaiting them one after the other would double the time
   * to first byte for no reason (spec §77).
   */
  const canRecordOpeningBalance = roleHasPermission(session.role, PERMISSIONS.MANAGE_ACCOUNTING);
  const [customerResult, invoicesResult, paymentsResult, creditNotesResult, statementResult, openingsResult] = await Promise.all([
    tryServer(() => serverApi.get<Customer>(`sales/customers/${id}`)),
    canViewInvoices
      ? tryServer(() =>
          serverApi.list<Invoice>("sales/invoices", { query: { customer: id, page_size: 10 } }),
        )
      : forbidden,
    canViewPayments
      ? tryServer(() =>
          serverApi.list<CustomerPayment>("sales/payments", { query: { customer: id, page_size: 5 } }),
        )
      : forbidden,
    canViewCreditNotes
      ? tryServer(() =>
          serverApi.list<CreditNote>("sales/credit-notes", { query: { customer: id, page_size: 5 } }),
        )
      : forbidden,
    // No period: the server's default, fiscal year to date. Its closing balance covers every earlier year too.
    canViewStatement
      ? tryServer(() => serverApi.get<CustomerStatement>(`reports/receivables/customer-statement/${id}`))
      : forbidden,
    canViewInvoices
      ? tryServer(() =>
          serverApi.list<CustomerOpeningBalance>("sales/opening-balances", { query: { customer: id, page_size: 5 } }),
        )
      : forbidden,
  ]);

  if (!customerResult.ok) {
    const error = customerResult.error;
    if (error instanceof ApiError && error.isNotFound) notFound();
    return (
      <>
        <PageHeader title="Customer" />
        <ErrorState message={error.message} reference={referenceOf(error)} />
      </>
    );
  }

  const customer = customerResult.data;
  const invoices: Paginated<Invoice> | undefined = invoicesResult.ok
    ? invoicesResult.data
    : undefined;
  const payments: Paginated<CustomerPayment> | undefined = paymentsResult.ok ? paymentsResult.data : undefined;
  const creditNotes: Paginated<CreditNote> | undefined = creditNotesResult.ok ? creditNotesResult.data : undefined;
  const statement: CustomerStatement | undefined = statementResult.ok ? statementResult.data : undefined;
  const openings: Paginated<CustomerOpeningBalance> | undefined = openingsResult.ok ? openingsResult.data : undefined;
  // Shown when there is something to show, or when this member can add one.
  const showOpenings = canViewInvoices && (canRecordOpeningBalance || !openingsResult.ok || (openings?.count ?? 0) > 0);

  const openingColumns: Column<CustomerOpeningBalance>[] = [
    { key: "number", header: "Number", cell: (row) => <span className="tabular">{row.number}</span> },
    { key: "opening_date", header: "Opening date", cell: (row) => formatDate(row.opening_date) },
    {
      key: "status",
      header: "Status",
      hideBelow: "sm",
      cell: (row) => <StatusBadge status={row.status} map={OPENING_BALANCE_STATUS} size="sm" />,
    },
    {
      key: "amount_due",
      header: "Balance due",
      numeric: true,
      cell: (row) => <Money value={row.amount_due} currency={row.currency} strong />,
    },
  ];

  const paymentColumns: Column<CustomerPayment>[] = [
    {
      key: "payment_number",
      header: "Payment",
      cell: (payment) => <span className="tabular">{payment.payment_number}</span>,
    },
    { key: "payment_date", header: "Date", cell: (payment) => formatDate(payment.payment_date) },
    {
      key: "payment_method",
      header: "Method",
      hideBelow: "sm",
      cell: (payment) => PAYMENT_METHOD_LABELS[payment.payment_method] ?? payment.payment_method,
    },
    {
      key: "amount",
      header: "Amount",
      numeric: true,
      cell: (payment) => <Money value={payment.amount} currency={payment.currency} strong />,
    },
  ];

  const creditNoteColumns: Column<CreditNote>[] = [
    {
      key: "credit_note_number",
      header: "Credit note",
      cell: (note) => <span className="tabular">{note.credit_note_number || "Draft"}</span>,
    },
    { key: "credit_note_date", header: "Date", cell: (note) => formatDate(note.credit_note_date) },
    {
      key: "status",
      header: "Status",
      cell: (note) => <StatusBadge status={note.status} map={CREDIT_NOTE_STATUS} size="sm" />,
    },
    {
      key: "total",
      header: "Total",
      numeric: true,
      cell: (note) => <Money value={note.total} currency={note.currency} strong />,
    },
  ];

  const invoiceColumns: Column<Invoice>[] = [
    {
      key: "invoice_number",
      header: "Invoice",
      cell: (invoice) => <span className="tabular">{invoice.invoice_number}</span>,
    },
    {
      key: "invoice_date",
      header: "Date",
      cell: (invoice) => formatDate(invoice.invoice_date),
    },
    {
      key: "due_date",
      header: "Due",
      hideBelow: "sm",
      cell: (invoice) => formatDate(invoice.due_date),
    },
    {
      key: "status",
      header: "Status",
      cell: (invoice) => <StatusBadge status={invoice.status} map={INVOICE_STATUS} size="sm" />,
    },
    {
      key: "total",
      header: "Total",
      numeric: true,
      cell: (invoice) => <Money value={invoice.total} currency={invoice.currency} />,
    },
    {
      key: "amount_due",
      header: "Due",
      numeric: true,
      cell: (invoice) => (
        <Money value={invoice.amount_due} currency={invoice.currency} strong />
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title={customer.display_name}
        breadcrumbs={[
          { label: "Customers", href: "/sales/customers" },
          { label: customer.display_name },
        ]}
        meta={
          <Badge tone={customer.is_active ? "success" : "neutral"} marker={customer.is_active}>
            {customer.is_active ? "Active" : "Inactive"}
          </Badge>
        }
        description={
          <span className="tabular">
            {customer.customer_code}
            {customer.gstin ? ` · GSTIN ${customer.gstin}` : ""}
          </span>
        }
        actions={
          <>
            {canViewStatement ? (
              <LinkButton href={`/sales/customers/${customer.id}/statement`}>Statement</LinkButton>
            ) : null}
            {canManage ? (
              <Link
                href={`/sales/customers/${customer.id}/edit`}
                className="inline-flex h-9 items-center rounded-md border border-ink-300 bg-white px-3.5 text-sm font-medium text-ink-800 transition-colors hover:bg-ink-50"
              >
                Edit
              </Link>
            ) : null}
            {roleHasPermission(session.role, PERMISSIONS.CREATE_INVOICE) ? (
              <Link
                href={`/sales/invoices/new?customer=${customer.id}`}
                className="inline-flex h-9 items-center rounded-md border border-brand-700 bg-brand-700 px-3.5 text-sm font-medium text-white transition-colors hover:bg-brand-800"
              >
                New invoice
              </Link>
            ) : null}
          </>
        }
      />

      <PageBody>
        {/*
          Every figure is the customer statement's (reports/selectors/receivables.py), fiscal year to
          date: the balance carries every earlier year in its opening balance. Nothing is added up here.
        */}
        {statement ? (
          <StatGrid columns={4}>
            <StatCard
              label="Balance"
              value={<Money value={statement.closing_balance} currency={customer.currency} strong />}
              hint="Opening balances and invoices less payments and credit notes, as of today"
              tone={statement.closing_balance.startsWith("-") ? "positive" : "default"}
            />
            <StatCard
              label="Invoiced this fiscal year"
              value={<Money value={statement.totals.invoiced} currency={customer.currency} />}
            />
            <StatCard
              label="Received this fiscal year"
              value={<Money value={statement.totals.received} currency={customer.currency} />}
              hint={
                <>
                  Credit notes <Money value={statement.totals.credited} currency={customer.currency} />
                </>
              }
            />
            <StatCard
              label="Payment terms"
              value={`Net ${customer.payment_terms_days}`}
              hint="Days from invoice date"
            />
          </StatGrid>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader title="Details" />
            <CardBody>
              <DetailList
                items={[
                  { label: "Legal name", value: customer.legal_name || "—" },
                  { label: "Currency", value: customer.currency },
                  {
                    label: "Email",
                    value: customer.email ? (
                      <a href={`mailto:${customer.email}`} className="text-brand-700 hover:underline">
                        {customer.email}
                      </a>
                    ) : (
                      "—"
                    ),
                  },
                  { label: "Phone", value: customer.phone || "—" },
                  { label: "GSTIN", value: customer.gstin || "—" },
                  { label: "PAN", value: customer.pan || "—" },
                  {
                    label: "Credit limit",
                    value: customer.credit_limit ? (
                      <Money value={customer.credit_limit} currency={customer.currency} />
                    ) : (
                      "No limit"
                    ),
                  },
                  { label: "Payment terms", value: `Net ${customer.payment_terms_days} days` },
                  ...(customer.notes ? [{ label: "Notes", value: customer.notes, span: true }] : []),
                ]}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Addresses" />
            <CardBody className="flex flex-col gap-4">
              <AddressBlock label="Billing" address={customer.billing_address} />
              <AddressBlock label="Shipping" address={customer.shipping_address} />
            </CardBody>
          </Card>
        </div>

        {canViewInvoices ? (
          <Section
            title="Recent invoices"
            actions={
              <Link
                href={`/sales/invoices?customer=${customer.id}`}
                className="text-xs font-medium text-brand-700 hover:underline"
              >
                View all
              </Link>
            }
          >
            <DataTable
              caption={`Recent invoices for ${customer.display_name}`}
              columns={invoiceColumns}
              data={invoices}
              error={invoicesResult.ok ? null : (invoicesResult.error as ApiError)}
              getRowId={(invoice) => invoice.id}
              getRowHref={(invoice) => `/sales/invoices/${invoice.id}`}
              emptyTitle="No invoices yet"
              emptyDescription="Invoices raised for this customer will appear here."
              page={1}
              pageSize={10}
              buildPageHref={() => `/sales/invoices?customer=${customer.id}`}
            />
          </Section>
        ) : null}

        {showOpenings ? (
          <Section
            title="Opening balances"
            description="What this customer owed before you started using these books."
            actions={
              canRecordOpeningBalance ? (
                <LinkButton href={`/sales/opening-balances/new?customer=${customer.id}`} size="sm">
                  Add opening balance
                </LinkButton>
              ) : null
            }
          >
            <DataTable
              caption={`Opening balances for ${customer.display_name}`}
              columns={openingColumns}
              data={openings}
              error={openingsResult.ok ? null : (openingsResult.error as ApiError)}
              getRowId={(row) => row.id}
              getRowHref={(row) => `/sales/opening-balances/${row.id}`}
              emptyTitle="No opening balance"
              emptyDescription="Add one if this customer owed you money when you started using these books."
              page={1}
              pageSize={5}
              buildPageHref={() => `/sales/opening-balances?customer=${customer.id}`}
            />
          </Section>
        ) : null}

        {canViewPayments || canViewCreditNotes ? (
          <div className="grid gap-4 xl:grid-cols-2">
            {canViewPayments ? (
              <Section
                title="Payments received"
                actions={
                  <Link
                    href={`/sales/payments?customer=${customer.id}`}
                    className="text-xs font-medium text-brand-700 hover:underline"
                  >
                    View all
                  </Link>
                }
              >
                <DataTable
                  caption={`Recent payments from ${customer.display_name}`}
                  columns={paymentColumns}
                  data={payments}
                  error={paymentsResult.ok ? null : (paymentsResult.error as ApiError)}
                  getRowId={(payment) => payment.id}
                  getRowHref={(payment) => `/sales/payments/${payment.id}`}
                  emptyTitle="No payments yet"
                  emptyDescription="Payments recorded from this customer will appear here."
                  page={1}
                  pageSize={5}
                  buildPageHref={() => `/sales/payments?customer=${customer.id}`}
                />
              </Section>
            ) : null}
            {canViewCreditNotes ? (
              <Section
                title="Credit notes"
                actions={
                  <Link
                    href={`/sales/credit-notes?customer=${customer.id}`}
                    className="text-xs font-medium text-brand-700 hover:underline"
                  >
                    View all
                  </Link>
                }
              >
                <DataTable
                  caption={`Recent credit notes for ${customer.display_name}`}
                  columns={creditNoteColumns}
                  data={creditNotes}
                  error={creditNotesResult.ok ? null : (creditNotesResult.error as ApiError)}
                  getRowId={(note) => note.id}
                  getRowHref={(note) => `/sales/credit-notes/${note.id}`}
                  emptyTitle="No credit notes"
                  emptyDescription="Credit notes issued to this customer will appear here."
                  page={1}
                  pageSize={5}
                  buildPageHref={() => `/sales/credit-notes?customer=${customer.id}`}
                />
              </Section>
            ) : null}
          </div>
        ) : null}
        <AuditHistory objectType="sales.Customer" objectId={id} timeZone={session.timeZone} />
      </PageBody>
    </>
  );
}

function AddressBlock({ label, address }: { label: string; address: Address | null }) {
  const lines = address
    ? [
        address.line1,
        address.line2,
        [address.city, address.state].filter(Boolean).join(", "),
        address.postal_code,
        address.country,
      ].filter((line): line is string => Boolean(line && line.trim()))
    : [];

  return (
    <div>
      <p className="text-2xs font-medium tracking-wide text-ink-500 uppercase">{label}</p>
      {lines.length > 0 ? (
        <address className="mt-1 text-sm not-italic text-ink-800">
          {lines.map((line) => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
          {address?.state_code ? (
            <span className="mt-1 block text-xs text-ink-500">
              State code {address.state_code}
            </span>
          ) : null}
        </address>
      ) : (
        <p className="mt-1 text-sm text-ink-400">Not set</p>
      )}
    </div>
  );
}

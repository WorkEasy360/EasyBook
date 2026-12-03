import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { DetailList, PageBody, Section } from "@/components/ui/detail";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Money } from "@/components/ui/money";
import { LinkButton } from "@/components/ui/link-button";
import { PrintButton } from "@/components/ui/print-button";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { INVOICE_STATUS, OPENING_BALANCE_STATUS, PAYMENT_METHOD_LABELS, StatusBadge } from "@/components/ui/status-badge";
import { ErrorState, ForbiddenState } from "@/components/ui/states";
import { PartyCard } from "@/features/documents/document-view";
import { RefundsSection } from "@/features/sales/refunds-section";
import { money } from "@/lib/money";
import { serverApi, tryServer } from "@/lib/api/server";
import { accountLabel, recordsById } from "@/lib/api/lookups";
import { wholeList } from "@/lib/list-query";
import { requireSession } from "@/lib/auth/context";
import { PERMISSIONS, roleHasPermission } from "@/lib/authz/permissions";
import { ApiError, referenceOf } from "@/lib/api/errors";
import { formatDate, formatDateTime } from "@/lib/datetime";
import type { Account } from "@/types/api/accounting";
import type {
  Customer,
  CustomerOpeningBalance,
  CustomerPayment,
  CustomerRefund,
  Invoice,
  PaymentAllocation,
} from "@/types/api/sales";
import { AuditHistory } from "@/features/shared/audit-history";

/** What an applied allocation settled, as it stands today: an invoice or a customer opening balance. */
interface Settled {
  number: string;
  date: string;
  status: ReactNode;
  amountDue: string;
  currency: string;
}

export const metadata: Metadata = { title: "Payment" };

/**
 * Read-only: CustomerPaymentDetailView is a RetrieveAPIView and the model
 * refuses any update after insert (sales/models/payment.py), so there is no
 * edit, and no reversal endpoint either. Credit it still holds (its
 * unapplied part, less refunds) can be refunded from here.
 */
export default async function PaymentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await params;
  const role = session.role;

  if (!roleHasPermission(role, PERMISSIONS.VIEW_PAYMENTS)) {
    return (
      <>
        <PageHeader title="Payment" />
        <ForbiddenState resource="payments" />
      </>
    );
  }

  const result = await tryServer(() => serverApi.get<CustomerPayment>(`sales/payments/${id}`));
  if (!result.ok) {
    if (result.error instanceof ApiError && result.error.isNotFound) notFound();
    return (
      <>
        <PageHeader title="Payment" />
        <ErrorState title="Could not load the payment" message={result.error.message} reference={referenceOf(result.error)} />
      </>
    );
  }

  const payment = result.data;
  const canViewAccounting = roleHasPermission(role, PERMISSIONS.VIEW_ACCOUNTING);
  // Neither an invoice nor an opening balance: the unapplied remainder.
  const applied = payment.allocations.filter(
    (allocation) => allocation.invoice !== null || allocation.opening_balance !== null,
  );
  const unapplied = payment.allocations.find(
    (allocation) => allocation.invoice === null && allocation.opening_balance === null,
  );
  const canViewInvoices = roleHasPermission(role, PERMISSIONS.VIEW_INVOICES);

  const [customer, invoices, openings, accounts, refunds] = await Promise.all([
    roleHasPermission(role, PERMISSIONS.VIEW_CUSTOMERS)
      ? tryServer(() => serverApi.get<Customer>(`sales/customers/${payment.customer}`))
      : Promise.resolve(null),
    canViewInvoices
      ? recordsById<Invoice>("sales/invoices", applied.map((allocation) => allocation.invoice))
      : Promise.resolve(new Map<string, Invoice>()),
    canViewInvoices
      ? recordsById<CustomerOpeningBalance>(
          "sales/opening-balances",
          applied.map((allocation) => allocation.opening_balance),
        )
      : Promise.resolve(new Map<string, CustomerOpeningBalance>()),
    canViewAccounting
      ? recordsById<Account>("accounting/accounts", [payment.destination_account])
      : Promise.resolve(new Map<string, Account>()),
    unapplied
      ? tryServer(() => serverApi.list<CustomerRefund>("sales/refunds", { query: { payment: payment.id, page_size: 50 } }))
      : Promise.resolve(null),
  ]);
  const available = payment.available_credit ?? "0";
  const canRefund = roleHasPermission(role, PERMISSIONS.REFUND_CUSTOMER_CREDIT) && money(available).gt(0);

  const customerName = customer?.ok ? customer.data.display_name : null;

  function settled(allocation: PaymentAllocation): Settled | undefined {
    if (allocation.opening_balance) {
      const opening = openings.get(allocation.opening_balance);
      return opening
        ? {
            number: opening.number,
            date: opening.opening_date,
            status: <StatusBadge status={opening.status} map={OPENING_BALANCE_STATUS} size="sm" />,
            amountDue: opening.amount_due,
            currency: opening.currency,
          }
        : undefined;
    }
    const invoice = allocation.invoice ? invoices.get(allocation.invoice) : undefined;
    return invoice
      ? {
          number: invoice.invoice_number,
          date: invoice.invoice_date,
          status: <StatusBadge status={invoice.status} map={INVOICE_STATUS} size="sm" />,
          amountDue: invoice.amount_due,
          currency: invoice.currency,
        }
      : undefined;
  }
  const none = <span className="text-ink-400">—</span>;

  const columns: Column<PaymentAllocation>[] = [
    {
      key: "document",
      header: "Document",
      cell: (allocation) => {
        const kind = allocation.opening_balance ? "Opening balance" : "Invoice";
        const number = settled(allocation)?.number;
        return (
          <span>
            <span className="tabular">{number || kind}</span>
            {allocation.opening_balance ? <span className="block text-xs text-ink-500">Opening balance</span> : null}
          </span>
        );
      },
    },
    {
      key: "date",
      header: "Date",
      hideBelow: "sm",
      cell: (allocation) => {
        const doc = settled(allocation);
        return doc ? formatDate(doc.date) : none;
      },
    },
    {
      key: "status",
      header: "Status now",
      hideBelow: "md",
      cell: (allocation) => settled(allocation)?.status ?? none,
    },
    {
      key: "due",
      header: "Balance due now",
      numeric: true,
      hideBelow: "md",
      cell: (allocation) => {
        const doc = settled(allocation);
        return doc ? <Money value={doc.amountDue} currency={doc.currency} /> : none;
      },
    },
    {
      key: "amount",
      header: "Applied",
      numeric: true,
      cell: (allocation) => <Money value={allocation.amount} currency={payment.currency} strong />,
    },
  ];

  return (
    <>
      <PageHeader
        title={payment.payment_number}
        breadcrumbs={[{ label: "Payments received", href: "/sales/payments" }, { label: payment.payment_number }]}
        description={customerName ? `Received from ${customerName}` : undefined}
        actions={
          <>
            {canRefund ? (
              <LinkButton href={`/sales/refunds/new?payment=${payment.id}`}>Refund credit</LinkButton>
            ) : null}
            <PrintButton />
          </>
        }
      />

      <PageBody className="print-document">
        <StatGrid columns={2}>
          <StatCard label="Amount received" value={<Money value={payment.amount} currency={payment.currency} />} />
          <StatCard
            label="Unapplied credit"
            value={
              unapplied ? <Money value={unapplied.amount} currency={payment.currency} /> : <Money value="0" currency={payment.currency} />
            }
            hint={
              unapplied ? (
                <>
                  Not applied to any invoice. Still held after refunds:{" "}
                  <Money value={available} currency={payment.currency} />
                </>
              ) : (
                "Fully applied to invoices."
              )
            }
          />
        </StatGrid>

        <div className="grid gap-4 lg:grid-cols-3">
          <PartyCard
            title="Customer"
            href={`/sales/customers/${payment.customer}`}
            name={customerName}
            code={customer?.ok ? customer.data.customer_code : null}
            gstin={customer?.ok ? customer.data.gstin : null}
            address={customer?.ok ? customer.data.billing_address : null}
          />
          <Card className="lg:col-span-2">
            <CardHeader title="Details" />
            <CardBody>
              <DetailList
                items={[
                  { label: "Payment date", value: formatDate(payment.payment_date) },
                  { label: "Method", value: PAYMENT_METHOD_LABELS[payment.payment_method] ?? payment.payment_method },
                  { label: "Reference", value: payment.reference || "—" },
                  { label: "Currency", value: payment.currency },
                  ...(canViewAccounting
                    ? [{ label: "Received into", value: accountLabel(accounts, payment.destination_account) }]
                    : []),
                  { label: "Recorded", value: formatDateTime(payment.created_at, { timeZone: session.timeZone }) },
                  ...(payment.notes
                    ? [{ label: "Notes", value: <span className="whitespace-pre-line">{payment.notes}</span>, span: true }]
                    : []),
                ]}
              />
            </CardBody>
          </Card>
        </div>

        <Section
          title="Applied to invoices"
          description="Amounts applied when the payment was recorded, to invoices and customer opening balances. Status and balance are as they stand today."
        >
          <DataTable
            caption={`Invoices and opening balances ${payment.payment_number} was applied to`}
            columns={columns}
            data={wholeList(applied)}
            getRowId={(allocation) => allocation.id}
            getRowHref={(allocation) =>
              allocation.opening_balance
                ? `/sales/opening-balances/${allocation.opening_balance}`
                : `/sales/invoices/${allocation.invoice}`
            }
            emptyTitle="Not applied to any invoice"
            emptyDescription="The whole payment is held as unapplied customer credit."
            page={1}
            pageSize={Math.max(applied.length, 1)}
            buildPageHref={() => `/sales/payments/${payment.id}`}
          />
        </Section>

        {refunds ? (
          <RefundsSection
            result={refunds}
            documentNumber={payment.payment_number}
            listHref={`/sales/refunds?customer=${payment.customer}`}
          />
        ) : null}

        <p className="text-xs text-ink-500">
          A recorded payment cannot be edited or deleted. See{" "}
          <Link href={`/sales/invoices?customer=${payment.customer}`} className="text-brand-700 hover:underline">
            this customer&apos;s invoices
          </Link>
          .
        </p>
        <AuditHistory objectType="sales.CustomerPayment" objectId={id} timeZone={session.timeZone} />
      </PageBody>
    </>
  );
}

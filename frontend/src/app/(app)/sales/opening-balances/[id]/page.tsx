import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { DetailList, PageBody } from "@/components/ui/detail";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { LinkButton } from "@/components/ui/link-button";
import { Money } from "@/components/ui/money";
import { PrintButton } from "@/components/ui/print-button";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { OPENING_BALANCE_STATUS, StatusBadge } from "@/components/ui/status-badge";
import { ErrorState, ForbiddenState } from "@/components/ui/states";
import { PartyCard } from "@/features/documents/document-view";
import { DocumentAction } from "@/features/shared/document-action";
import { serverApi, tryServer } from "@/lib/api/server";
import { accountLabel, recordsById } from "@/lib/api/lookups";
import { requireSession } from "@/lib/auth/context";
import { PERMISSIONS, roleHasPermission } from "@/lib/authz/permissions";
import { ApiError, referenceOf } from "@/lib/api/errors";
import { formatDate, formatDateTime } from "@/lib/datetime";
import { money } from "@/lib/money";
import type { Account } from "@/types/api/accounting";
import type { Customer, CustomerOpeningBalance } from "@/types/api/sales";
import { AuditHistory } from "@/features/shared/audit-history";

export const metadata: Metadata = { title: "Opening balance" };

/**
 * A customer opening balance (sales/models/opening_balance.py). Amount paid
 * and due are the server's. The only change is Void, which the backend refuses
 * once a payment has been applied (opening_balance_has_payments).
 */
export default async function OpeningBalanceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await params;
  const role = session.role;

  if (!roleHasPermission(role, PERMISSIONS.VIEW_INVOICES)) {
    return (
      <>
        <PageHeader title="Opening balance" />
        <ForbiddenState resource="opening balances" />
      </>
    );
  }

  const result = await tryServer(() => serverApi.get<CustomerOpeningBalance>(`sales/opening-balances/${id}`));
  if (!result.ok) {
    if (result.error instanceof ApiError && result.error.isNotFound) notFound();
    return (
      <>
        <PageHeader title="Opening balance" />
        <ErrorState title="Could not load the opening balance" message={result.error.message} reference={referenceOf(result.error)} />
      </>
    );
  }

  const opening = result.data;
  const canViewAccounting = roleHasPermission(role, PERMISSIONS.VIEW_ACCOUNTING);
  const [customer, accounts] = await Promise.all([
    roleHasPermission(role, PERMISSIONS.VIEW_CUSTOMERS)
      ? tryServer(() => serverApi.get<Customer>(`sales/customers/${opening.customer}`))
      : Promise.resolve(null),
    canViewAccounting
      ? recordsById<Account>("accounting/accounts", [opening.receivable_account, opening.contra_account])
      : Promise.resolve(new Map<string, Account>()),
  ]);
  const customerName = customer?.ok ? customer.data.display_name : null;

  const isOpen = opening.status === "open";
  const hasPayments = money(opening.amount_paid).gt(0);
  const canPay = isOpen && money(opening.amount_due).gt(0) && roleHasPermission(role, PERMISSIONS.RECORD_PAYMENT);
  const canVoid = isOpen && !hasPayments && roleHasPermission(role, PERMISSIONS.MANAGE_ACCOUNTING);

  return (
    <>
      <PageHeader
        title={opening.number}
        breadcrumbs={[{ label: "Opening balances", href: "/sales/opening-balances" }, { label: opening.number }]}
        description={customerName ? `Owed by ${customerName} before these books started` : undefined}
        actions={
          <>
            <PrintButton />
            {canPay ? (
              <LinkButton href={`/sales/payments/new?opening_balance=${opening.id}`} variant="primary">
                Record payment
              </LinkButton>
            ) : null}
            {canVoid ? (
              <DocumentAction
                resource="sales/opening-balances"
                id={opening.id}
                action="void"
                label="Void"
                variant="danger"
                confirmTitle={`Void ${opening.number}?`}
                confirmMessage={
                  <p>
                    Posts a reversing journal, so this amount no longer counts as owed by the customer. The opening
                    balance stays on record, marked void. This cannot be undone.
                  </p>
                }
                successTitle={`${opening.number} voided`}
              />
            ) : null}
          </>
        }
      />
      <PageBody className="print-document">
        <StatGrid columns={3}>
          <StatCard label="Amount" value={<Money value={opening.amount} currency={opening.currency} strong />} />
          <StatCard label="Paid" value={<Money value={opening.amount_paid} currency={opening.currency} />} />
          <StatCard
            label="Balance due"
            value={<Money value={opening.amount_due} currency={opening.currency} strong />}
            hint={isOpen ? `Due ${formatDate(opening.due_date)}` : "Void: nothing is owed."}
          />
        </StatGrid>

        <div className="grid gap-4 lg:grid-cols-3">
          <PartyCard
            title="Customer"
            href={`/sales/customers/${opening.customer}`}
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
                  { label: "Status", value: <StatusBadge status={opening.status} map={OPENING_BALANCE_STATUS} size="sm" /> },
                  { label: "Opening date", value: formatDate(opening.opening_date) },
                  { label: "Due date", value: formatDate(opening.due_date) },
                  { label: "Reference", value: opening.reference || "—" },
                  { label: "Currency", value: opening.currency },
                  ...(canViewAccounting
                    ? [
                        { label: "Receivable account", value: accountLabel(accounts, opening.receivable_account) },
                        { label: "Equity account", value: accountLabel(accounts, opening.contra_account) },
                      ]
                    : []),
                  { label: "Recorded", value: formatDateTime(opening.created_at, { timeZone: session.timeZone }) },
                  ...(opening.voided_at
                    ? [{ label: "Voided", value: formatDateTime(opening.voided_at, { timeZone: session.timeZone }) }]
                    : []),
                  ...(opening.notes
                    ? [{ label: "Notes", value: <span className="whitespace-pre-line">{opening.notes}</span>, span: true }]
                    : []),
                ]}
              />
            </CardBody>
          </Card>
        </div>

        <p className="text-xs text-ink-500">
          {hasPayments && isOpen
            ? "A payment has been applied to this opening balance, so it can no longer be voided."
            : "An opening balance is not an invoice: it never counts as sales or GST."}
        </p>
        <AuditHistory objectType="sales.CustomerOpeningBalance" objectId={id} timeZone={session.timeZone} />
      </PageBody>
    </>
  );
}

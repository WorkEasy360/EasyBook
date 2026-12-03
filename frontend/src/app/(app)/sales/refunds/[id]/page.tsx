import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { DetailList, PageBody } from "@/components/ui/detail";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Money } from "@/components/ui/money";
import { PrintButton } from "@/components/ui/print-button";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { PAYMENT_METHOD_LABELS } from "@/components/ui/status-badge";
import { ErrorState, ForbiddenState } from "@/components/ui/states";
import { PartyCard } from "@/features/documents/document-view";
import { serverApi, tryServer } from "@/lib/api/server";
import { accountLabel, recordsById } from "@/lib/api/lookups";
import { appHref } from "@/lib/routes";
import { requireSession } from "@/lib/auth/context";
import { PERMISSIONS, roleHasPermission } from "@/lib/authz/permissions";
import { ApiError, referenceOf } from "@/lib/api/errors";
import { formatDate, formatDateTime } from "@/lib/datetime";
import type { Account } from "@/types/api/accounting";
import type { CreditNote, Customer, CustomerPayment, CustomerRefund } from "@/types/api/sales";
import { AuditHistory } from "@/features/shared/audit-history";

export const metadata: Metadata = { title: "Refund" };

/**
 * Read-only and printable (a refund voucher). A refund is append-only
 * (sales/models/refund.py): no edit, no void.
 */
export default async function RefundDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await params;
  const role = session.role;

  if (!roleHasPermission(role, PERMISSIONS.VIEW_PAYMENTS)) {
    return (
      <>
        <PageHeader title="Refund" />
        <ForbiddenState resource="refunds" />
      </>
    );
  }

  const result = await tryServer(() => serverApi.get<CustomerRefund>(`sales/refunds/${id}`));
  if (!result.ok) {
    if (result.error instanceof ApiError && result.error.isNotFound) notFound();
    return (
      <>
        <PageHeader title="Refund" />
        <ErrorState title="Could not load the refund" message={result.error.message} reference={referenceOf(result.error)} />
      </>
    );
  }

  const refund = result.data;
  const canViewAccounting = roleHasPermission(role, PERMISSIONS.VIEW_ACCOUNTING);
  const [customer, source, accounts] = await Promise.all([
    roleHasPermission(role, PERMISSIONS.VIEW_CUSTOMERS)
      ? tryServer(() => serverApi.get<Customer>(`sales/customers/${refund.customer}`))
      : Promise.resolve(null),
    refund.source_payment
      ? tryServer(() => serverApi.get<CustomerPayment>(`sales/payments/${refund.source_payment}`)).then((r) =>
          r.ok ? { href: `/sales/payments/${r.data.id}`, label: `Payment ${r.data.payment_number}` } : null,
        )
      : roleHasPermission(role, PERMISSIONS.VIEW_CREDIT_NOTES)
        ? tryServer(() => serverApi.get<CreditNote>(`sales/credit-notes/${refund.source_credit_note}`)).then((r) =>
            r.ok ? { href: `/sales/credit-notes/${r.data.id}`, label: `Credit note ${r.data.credit_note_number}` } : null,
          )
        : Promise.resolve(null),
    canViewAccounting
      ? recordsById<Account>("accounting/accounts", [refund.source_account, refund.credit_account])
      : Promise.resolve(new Map<string, Account>()),
  ]);
  const customerName = customer?.ok ? customer.data.display_name : null;

  return (
    <>
      <PageHeader
        title={refund.refund_number}
        breadcrumbs={[{ label: "Refunds", href: "/sales/refunds" }, { label: refund.refund_number }]}
        description={customerName ? `Refunded to ${customerName}` : undefined}
        actions={<PrintButton />}
      />
      <PageBody className="print-document">
        <StatGrid columns={2}>
          <StatCard label="Amount refunded" value={<Money value={refund.amount} currency={refund.currency} strong />} />
          <StatCard
            label="Refund of"
            value={
              source ? (
                <Link href={appHref(source.href)} className="text-brand-700 hover:underline">
                  {source.label}
                </Link>
              ) : refund.source_payment ? (
                "A payment"
              ) : (
                "A credit note"
              )
            }
            hint="The credit it held for the customer is reduced by this amount."
          />
        </StatGrid>

        <div className="grid gap-4 lg:grid-cols-3">
          <PartyCard
            title="Customer"
            href={`/sales/customers/${refund.customer}`}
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
                  { label: "Refund date", value: formatDate(refund.refund_date) },
                  { label: "Method", value: PAYMENT_METHOD_LABELS[refund.payment_method] ?? refund.payment_method },
                  { label: "Reference", value: refund.reference || "—" },
                  { label: "Currency", value: refund.currency },
                  ...(canViewAccounting
                    ? [
                        { label: "Paid from", value: accountLabel(accounts, refund.source_account) },
                        { label: "Customer credit released", value: accountLabel(accounts, refund.credit_account) },
                      ]
                    : []),
                  { label: "Recorded", value: formatDateTime(refund.created_at, { timeZone: session.timeZone }) },
                  ...(refund.notes
                    ? [{ label: "Notes", value: <span className="whitespace-pre-line">{refund.notes}</span>, span: true }]
                    : []),
                ]}
              />
            </CardBody>
          </Card>
        </div>

        <p className="text-xs text-ink-500">A recorded refund cannot be edited or deleted.</p>
        <AuditHistory objectType="sales.CustomerRefund" objectId={id} timeZone={session.timeZone} />
      </PageBody>
    </>
  );
}

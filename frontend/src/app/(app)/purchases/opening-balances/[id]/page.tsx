import type { Metadata } from "next";
import Link from "next/link";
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
import { AuditHistory } from "@/features/shared/audit-history";
import { serverApi, tryServer } from "@/lib/api/server";
import { accountLabel, recordsById } from "@/lib/api/lookups";
import { requireSession } from "@/lib/auth/context";
import { PERMISSIONS, roleHasPermission } from "@/lib/authz/permissions";
import { ApiError, referenceOf } from "@/lib/api/errors";
import { formatDate, formatDateTime } from "@/lib/datetime";
import { money } from "@/lib/money";
import type { Account } from "@/types/api/accounting";
import type { Vendor, VendorOpeningBalance } from "@/types/api/purchases";

export const metadata: Metadata = { title: "Vendor opening balance" };

/**
 * A vendor opening balance (purchases/models/opening_balance.py). Amount paid
 * and due are the server's. The only change is Void, which the backend refuses
 * once a payment has been applied (opening_balance_has_payments).
 */
export default async function VendorOpeningBalanceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const { id } = await params;
  const role = session.role;

  if (!roleHasPermission(role, PERMISSIONS.VIEW_BILLS)) {
    return (
      <>
        <PageHeader title="Vendor opening balance" />
        <ForbiddenState resource="vendor opening balances" />
      </>
    );
  }

  const result = await tryServer(() => serverApi.get<VendorOpeningBalance>(`purchases/opening-balances/${id}`));
  if (!result.ok) {
    if (result.error instanceof ApiError && result.error.isNotFound) notFound();
    return (
      <>
        <PageHeader title="Vendor opening balance" />
        <ErrorState
          title="Could not load the opening balance"
          message={result.error.message}
          reference={referenceOf(result.error)}
        />
      </>
    );
  }

  const opening = result.data;
  const canViewAccounting = roleHasPermission(role, PERMISSIONS.VIEW_ACCOUNTING);
  const [vendor, accounts] = await Promise.all([
    roleHasPermission(role, PERMISSIONS.VIEW_VENDORS)
      ? tryServer(() => serverApi.get<Vendor>(`purchases/vendors/${opening.vendor}`))
      : Promise.resolve(null),
    canViewAccounting
      ? recordsById<Account>("accounting/accounts", [opening.payable_account, opening.contra_account])
      : Promise.resolve(new Map<string, Account>()),
  ]);
  const vendorName = vendor?.ok ? vendor.data.display_name : null;

  const isOpen = opening.status === "open";
  const hasPayments = money(opening.amount_paid).gt(0);
  const canPay = isOpen && money(opening.amount_due).gt(0) && roleHasPermission(role, PERMISSIONS.RECORD_VENDOR_PAYMENT);
  const canVoid = isOpen && !hasPayments && roleHasPermission(role, PERMISSIONS.MANAGE_ACCOUNTING);

  return (
    <>
      <PageHeader
        title={opening.number}
        breadcrumbs={[{ label: "Vendor opening balances", href: "/purchases/opening-balances" }, { label: opening.number }]}
        description={vendorName ? `Owed to ${vendorName} before these books started` : undefined}
        actions={
          <>
            <PrintButton />
            {canPay ? (
              <LinkButton href={`/purchases/payments/new?opening_balance=${opening.id}`} variant="primary">
                Record payment
              </LinkButton>
            ) : null}
            {canVoid ? (
              <DocumentAction
                resource="purchases/opening-balances"
                id={opening.id}
                action="void"
                label="Void"
                variant="danger"
                confirmTitle={`Void ${opening.number}?`}
                confirmMessage={
                  <p>
                    Posts a reversing journal, so this amount no longer counts as owed to the vendor. The opening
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
            title="Vendor"
            href={`/purchases/vendors/${opening.vendor}`}
            name={vendorName}
            code={vendor?.ok ? vendor.data.vendor_code : null}
            gstin={vendor?.ok ? vendor.data.gstin : null}
            address={vendor?.ok ? vendor.data.billing_address : null}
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
                        { label: "Payable account", value: accountLabel(accounts, opening.payable_account) },
                        { label: "Equity account", value: accountLabel(accounts, opening.contra_account) },
                      ]
                    : []),
                  {
                    label: "Journal",
                    value: opening.accounting_journal ? (
                      canViewAccounting ? (
                        <Link
                          href={`/accounting/journals/${opening.accounting_journal}`}
                          className="text-brand-700 hover:underline"
                        >
                          View journal
                        </Link>
                      ) : (
                        "Posted"
                      )
                    ) : (
                      "—"
                    ),
                  },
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
            : "An opening balance is not a bill: it never counts as a purchase, an expense or GST input."}
        </p>
        <AuditHistory objectType="purchases.VendorOpeningBalance" objectId={id} timeZone={session.timeZone} />
      </PageBody>
    </>
  );
}

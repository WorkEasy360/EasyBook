import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { PageBody } from "@/components/ui/detail";
import { EmptyState, ErrorState, ForbiddenState } from "@/components/ui/states";
import { RefundForm, type RefundSource } from "@/features/sales/refund-form";
import { serverApi, tryServer } from "@/lib/api/server";
import { paramOf, type RawSearchParams } from "@/lib/list-query";
import { requireSession } from "@/lib/auth/context";
import { PERMISSIONS, roleHasPermission } from "@/lib/authz/permissions";
import { referenceOf } from "@/lib/api/errors";
import { money } from "@/lib/money";
import type { CreditNote, CustomerPayment, CustomerRefund } from "@/types/api/sales";

export const metadata: Metadata = { title: "Refund customer credit" };

const CRUMBS = [{ label: "Refunds", href: "/sales/refunds" }, { label: "New" }];

/**
 * `?payment=<id>` or `?credit_note=<id>`: the document whose credit is paid
 * back. Its server-reported `available_credit` is the most that can be
 * refunded (the backend re-checks it under a row lock).
 */
export default async function NewRefundPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const session = await requireSession();
  const params = await searchParams;
  const role = session.role;

  if (!roleHasPermission(role, PERMISSIONS.REFUND_CUSTOMER_CREDIT)) {
    return (
      <>
        <PageHeader title="Refund customer credit" breadcrumbs={CRUMBS} />
        <ForbiddenState resource="refunding customers" />
      </>
    );
  }

  const paymentId = paramOf(params, "payment");
  const creditNoteId = paramOf(params, "credit_note");
  const [loaded, latest] = await Promise.all([
    paymentId
      ? tryServer(() => serverApi.get<CustomerPayment>(`sales/payments/${paymentId}`)).then((r) =>
          r.ok
            ? {
                ok: true as const,
                source: {
                  kind: "payment",
                  id: r.data.id,
                  number: r.data.payment_number,
                  available: r.data.available_credit ?? "0",
                  date: r.data.payment_date,
                } satisfies RefundSource,
              }
            : r,
        )
      : creditNoteId
        ? tryServer(() => serverApi.get<CreditNote>(`sales/credit-notes/${creditNoteId}`)).then((r) =>
            r.ok
              ? {
                  ok: true as const,
                  source: {
                    kind: "credit_note",
                    id: r.data.id,
                    number: r.data.credit_note_number,
                    available: r.data.available_credit ?? "0",
                    date: r.data.credit_note_date,
                  } satisfies RefundSource,
                }
              : r,
          )
        : Promise.resolve(null),
    // The account the last refund was paid from is the best default: there is no organization default.
    tryServer(() => serverApi.list<CustomerRefund>("sales/refunds", { query: { page_size: 1 } })),
  ]);

  if (loaded === null) {
    return (
      <>
        <PageHeader title="Refund customer credit" breadcrumbs={CRUMBS} />
        <EmptyState
          title="Choose what to refund"
          description="Open the payment or credit note that holds the customer's credit and choose Refund there."
        />
      </>
    );
  }
  if (!loaded.ok) {
    return (
      <>
        <PageHeader title="Refund customer credit" breadcrumbs={CRUMBS} />
        <ErrorState title="Could not load the document to refund" message={loaded.error.message} reference={referenceOf(loaded.error)} />
      </>
    );
  }

  const { source } = loaded;
  if (!money(source.available).gt(0)) {
    return (
      <>
        <PageHeader title="Refund customer credit" breadcrumbs={CRUMBS} />
        <EmptyState
          title={`${source.number} holds no credit to refund`}
          description="Only the part of a payment or credit note not applied to an invoice can be refunded, once."
        />
      </>
    );
  }

  const previous = latest.ok ? latest.data.results[0] : undefined;
  return (
    <>
      <PageHeader
        title={`Refund ${source.number}`}
        breadcrumbs={CRUMBS}
        description="Posted to the ledger as soon as it is recorded. A recorded refund cannot be edited."
      />
      <PageBody className="max-w-5xl">
        <RefundForm source={source} defaultAccountId={previous?.source_account ?? null} />
      </PageBody>
    </>
  );
}

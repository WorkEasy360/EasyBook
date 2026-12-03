import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { PageBody } from "@/components/ui/detail";
import { ForbiddenState } from "@/components/ui/states";
import { OpeningBalanceForm, type OpeningBalanceFormInitial } from "@/features/sales/opening-balance-form";
import { serverApi, tryServer } from "@/lib/api/server";
import { paramOf, type RawSearchParams } from "@/lib/list-query";
import { requireSession } from "@/lib/auth/context";
import { PERMISSIONS, roleHasPermission } from "@/lib/authz/permissions";
import { todayInZone } from "@/lib/datetime";
import type { CustomerOpeningBalance } from "@/types/api/sales";

export const metadata: Metadata = { title: "Add opening balance" };

const CRUMBS = [{ label: "Opening balances", href: "/sales/opening-balances" }, { label: "New" }];

/**
 * `?customer=<id>` preselects the customer (the customer page's "Add opening
 * balance"). The accounts default to those of the last opening balance
 * recorded: there are no organization default accounts.
 */
export default async function NewOpeningBalancePage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const session = await requireSession();
  const params = await searchParams;

  // Recording posts to an equity account, so the API requires MANAGE_ACCOUNTING.
  if (!roleHasPermission(session.role, PERMISSIONS.MANAGE_ACCOUNTING)) {
    return (
      <>
        <PageHeader title="Add opening balance" breadcrumbs={CRUMBS} />
        <ForbiddenState resource="recording opening balances" />
      </>
    );
  }

  const latest = await tryServer(() =>
    serverApi.list<CustomerOpeningBalance>("sales/opening-balances", { query: { page_size: 200 } }),
  );
  // The list is oldest first; the last row is the most recent.
  const previous = latest.ok ? latest.data.results.at(-1) : undefined;
  const initial: OpeningBalanceFormInitial = {
    receivable_account_id: previous?.receivable_account ?? null,
    contra_account_id: previous?.contra_account ?? null,
  };
  const customerId = paramOf(params, "customer");
  if (customerId) initial.customer_id = customerId;

  return (
    <>
      <PageHeader
        title="Add opening balance"
        breadcrumbs={CRUMBS}
        description="Bring in an amount a customer owed before you started using these books. Payments can then be applied to it like an invoice."
      />
      <PageBody className="max-w-5xl">
        <OpeningBalanceForm initial={initial} defaultDate={todayInZone(session.timeZone)} />
      </PageBody>
    </>
  );
}

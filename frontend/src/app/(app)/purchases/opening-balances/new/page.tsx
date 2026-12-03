import type { Metadata } from "next";
import { PageHeader } from "@/components/ui/page-header";
import { PageBody } from "@/components/ui/detail";
import { ForbiddenState } from "@/components/ui/states";
import {
  VendorOpeningBalanceForm,
  type VendorOpeningBalanceFormInitial,
} from "@/features/purchases/opening-balance-form";
import { serverApi, tryServer } from "@/lib/api/server";
import { paramOf, type RawSearchParams } from "@/lib/list-query";
import { requireSession } from "@/lib/auth/context";
import { PERMISSIONS, roleHasPermission } from "@/lib/authz/permissions";
import { todayInZone } from "@/lib/datetime";
import type { VendorOpeningBalance } from "@/types/api/purchases";

export const metadata: Metadata = { title: "Add vendor opening balance" };

const CRUMBS = [{ label: "Vendor opening balances", href: "/purchases/opening-balances" }, { label: "New" }];

/**
 * `?vendor=<id>` preselects the vendor (the vendor page's "Add opening
 * balance"). The accounts default to those of the last opening balance
 * recorded: there are no organization default accounts.
 */
export default async function NewVendorOpeningBalancePage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const session = await requireSession();
  const params = await searchParams;

  // Recording posts to an equity account, so the API requires MANAGE_ACCOUNTING.
  if (!roleHasPermission(session.role, PERMISSIONS.MANAGE_ACCOUNTING)) {
    return (
      <>
        <PageHeader title="Add opening balance" breadcrumbs={CRUMBS} />
        <ForbiddenState resource="recording vendor opening balances" />
      </>
    );
  }

  const latest = await tryServer(() =>
    serverApi.list<VendorOpeningBalance>("purchases/opening-balances", { query: { page_size: 200 } }),
  );
  // The list is oldest first; the last row is the most recent.
  const previous = latest.ok ? latest.data.results.at(-1) : undefined;
  const initial: VendorOpeningBalanceFormInitial = {
    payable_account_id: previous?.payable_account ?? null,
    contra_account_id: previous?.contra_account ?? null,
  };
  const vendorId = paramOf(params, "vendor");
  if (vendorId) initial.vendor_id = vendorId;

  return (
    <>
      <PageHeader
        title="Add opening balance"
        breadcrumbs={CRUMBS}
        description="Bring in an amount you owed a vendor before you started using these books. Payments can then be applied to it like a bill."
      />
      <PageBody className="max-w-5xl">
        <VendorOpeningBalanceForm initial={initial} defaultDate={todayInZone(session.timeZone)} />
      </PageBody>
    </>
  );
}

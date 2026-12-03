import Link from "next/link";
import { appHref } from "@/lib/routes";
import { cn } from "@/lib/cn";
import { PERMISSIONS, roleHasPermission, type Permission, type Role } from "@/lib/authz/permissions";

/**
 * "All | Recurring" tabs over a document list and its recurring profiles —
 * two existing pages, joined. A tab the role cannot open is not shown, and
 * with only one tab left there is nothing to switch, so nothing renders.
 */

type ModuleKey = "invoices" | "bills" | "expenses";

const MODULES: Record<ModuleKey, Array<{ key: "all" | "recurring"; label: string; href: string; permission: Permission }>> = {
  invoices: [
    { key: "all", label: "All Invoices", href: "/sales/invoices", permission: PERMISSIONS.VIEW_INVOICES },
    { key: "recurring", label: "Recurring Invoices", href: "/sales/recurring-invoices", permission: PERMISSIONS.VIEW_RECURRING_INVOICES },
  ],
  bills: [
    { key: "all", label: "All Bills", href: "/purchases/bills", permission: PERMISSIONS.VIEW_BILLS },
    { key: "recurring", label: "Recurring Bills", href: "/purchases/recurring-bills", permission: PERMISSIONS.VIEW_RECURRING_BILLS },
  ],
  expenses: [
    { key: "all", label: "All Expenses", href: "/purchases/expenses", permission: PERMISSIONS.VIEW_EXPENSES },
    { key: "recurring", label: "Recurring Expenses", href: "/purchases/recurring-expenses", permission: PERMISSIONS.VIEW_RECURRING_BILLS },
  ],
};

export function ModuleTabs({
  module,
  current,
  role,
}: {
  module: ModuleKey;
  current: "all" | "recurring";
  role: Role | string | null | undefined;
}) {
  const tabs = MODULES[module].filter((tab) => roleHasPermission(role, tab.permission));
  if (tabs.length < 2) return null;
  return (
    <nav aria-label="Views" className="border-b border-ink-200 bg-white px-4 sm:px-6">
      <ul className="-mb-px flex gap-6">
        {tabs.map((tab) => {
          const active = tab.key === current;
          return (
            <li key={tab.key}>
              <Link
                href={appHref(tab.href)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex border-b-2 py-2.5 text-sm font-semibold",
                  active
                    ? "border-brand-600 text-brand-700"
                    : "border-transparent text-ink-600 hover:border-ink-300 hover:text-ink-900",
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

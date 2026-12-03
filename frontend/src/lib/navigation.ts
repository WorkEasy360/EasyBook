import { PERMISSIONS, type Permission, type Role, roleHasAny } from "@/lib/authz/permissions";
import type { OptionalModule } from "@/lib/modules";

/**
 * The application's navigation model (WorkEasy360 Books upgrade, section 05).
 *
 * Every entry declares the permission(s) that make it reachable, taken from
 * the generated mirror of backend/authz/roles.py — and specifically the
 * permission the backend's LIST view checks for GET (its required_permission),
 * not the one needed to change things. A read-only role must still see the
 * page it can read. A section disappears when the role grants none of its
 * children — so a Viewer is never shown a route that would 403 on arrival.
 *
 * Recurring invoices, bills and expenses are TABS of their list pages
 * (features/shared/module-tabs.tsx), not separate entries, so there is one way
 * to reach each. Ask Books is the header's AI Assistant button. Accounting
 * statements and GST summaries are reached from Reports, whose entries open
 * the matching group of the report centre.
 *
 * Hiding is a usability decision, not a security one (spec §62). Django
 * authorizes every request regardless of what this file says.
 *
 * Entries marked `blocked` have no backend endpoint (or no platform contract)
 * yet. They are listed so the gap is visible in one place instead of being
 * rediscovered per feature, and they are NOT rendered.
 */

export interface NavItem {
  label: string;
  href: string;
  /** Visible when the role has ANY of these; an empty list means every role. */
  permissions: Permission[];
  /**
   * Set when no API exists to back the route. Never rendered; recorded so the
   * contract gap is auditable rather than silently dropped.
   */
  blocked?: string;
  /** An optional module (lib/modules.ts): hidden while the organization has it turned off. */
  module?: OptionalModule;
}

export interface NavSection {
  label: string;
  /**
   * The section's own page. With `items` too, the label opens this page (an
   * overview dashboard) and a separate button expands the children.
   */
  href?: string;
  items?: NavItem[];
  icon: NavIcon;
}

export type NavIcon =
  | "home"
  | "dashboard"
  | "items"
  | "sales"
  | "purchases"
  | "time"
  | "banking"
  | "accounting"
  | "tax"
  | "reports"
  | "documents"
  | "automation"
  | "helpdesk"
  | "ai"
  | "settings";

const NO_HELPDESK =
  "No WorkEasy360 Helpdesk contract — the unified Helpdesk exposes no API or launch URL to this product yet.";
const NO_CONNECT =
  "No WorkEasy Connect contract — the central integration platform exposes no API to this product yet.";
const NO_SUBSCRIPTION =
  "No subscription API — the WorkEasy360 entitlement check answers allow/deny only, with no plan, validity or usage.";

export const NAVIGATION: NavSection[] = [
  { label: "Home", href: "/dashboard", icon: "home" },
  {
    label: "Sales",
    href: "/sales",
    icon: "sales",
    items: [
      { label: "Customers", href: "/sales/customers", permissions: [PERMISSIONS.VIEW_CUSTOMERS] },
      { label: "Quotes", href: "/sales/quotes", permissions: [PERMISSIONS.VIEW_QUOTES] },
      { label: "Invoices", href: "/sales/invoices", permissions: [PERMISSIONS.VIEW_INVOICES] },
      { label: "Payments Received", href: "/sales/payments", permissions: [PERMISSIONS.VIEW_PAYMENTS] },
      { label: "Credit Notes", href: "/sales/credit-notes", permissions: [PERMISSIONS.VIEW_CREDIT_NOTES] },
      { label: "Sales Orders", href: "/sales/orders", permissions: [PERMISSIONS.VIEW_ORDERS], module: "sales_orders" },
      {
        label: "Delivery Challans",
        href: "/sales/deliveries",
        permissions: [PERMISSIONS.VIEW_DELIVERIES],
        module: "delivery_challans",
      },
      { label: "Projects", href: "/projects", permissions: [PERMISSIONS.VIEW_PROJECTS] },
      { label: "Timesheets", href: "/projects/timesheets", permissions: [PERMISSIONS.LOG_TIME] },
    ],
  },
  {
    label: "Purchases & Expenses",
    href: "/purchases",
    icon: "purchases",
    items: [
      { label: "Vendors", href: "/purchases/vendors", permissions: [PERMISSIONS.VIEW_VENDORS] },
      { label: "Bills", href: "/purchases/bills", permissions: [PERMISSIONS.VIEW_BILLS] },
      { label: "Expenses", href: "/purchases/expenses", permissions: [PERMISSIONS.VIEW_EXPENSES] },
      { label: "Payments Made", href: "/purchases/payments", permissions: [PERMISSIONS.VIEW_VENDOR_PAYMENTS] },
      { label: "Vendor Credits", href: "/purchases/vendor-credits", permissions: [PERMISSIONS.VIEW_VENDOR_CREDITS] },
      {
        label: "Purchase Orders",
        href: "/purchases/orders",
        permissions: [PERMISSIONS.VIEW_PURCHASE_ORDERS],
        module: "purchase_orders",
      },
      {
        label: "Goods Receipts",
        href: "/purchases/goods-receipts",
        permissions: [PERMISSIONS.VIEW_GOODS_RECEIPTS],
        module: "goods_receipts",
      },
    ],
  },
  {
    label: "Items",
    icon: "items",
    items: [
      { label: "Products & Services", href: "/items", permissions: [PERMISSIONS.VIEW_ITEMS] },
      { label: "Stock", href: "/inventory", permissions: [PERMISSIONS.VIEW_INVENTORY] },
      { label: "Stock Adjustments", href: "/inventory/adjustments", permissions: [PERMISSIONS.VIEW_INVENTORY] },
      { label: "Warehouses", href: "/inventory/warehouses", permissions: [PERMISSIONS.VIEW_INVENTORY] },
    ],
  },
  {
    label: "Cash & Banking",
    icon: "banking",
    items: [
      { label: "Accounts", href: "/banking/accounts", permissions: [PERMISSIONS.VIEW_BANK_ACCOUNTS] },
      { label: "Transactions", href: "/banking/transactions", permissions: [PERMISSIONS.VIEW_BANK_TRANSACTIONS] },
      { label: "Transfers", href: "/banking/transfers", permissions: [PERMISSIONS.VIEW_BANK_TRANSACTIONS] },
      { label: "Reconciliation", href: "/banking/reconciliation", permissions: [PERMISSIONS.VIEW_BANK_TRANSACTIONS] },
      { label: "Bank Rules", href: "/banking/rules", permissions: [PERMISSIONS.VIEW_BANK_TRANSACTIONS] },
    ],
  },
  {
    label: "Reports",
    href: "/reports",
    icon: "reports",
    items: [
      { label: "Business Summary", href: "/reports#business", permissions: [PERMISSIONS.VIEW_REPORTS] },
      { label: "Sales & Collections", href: "/reports#sales", permissions: [PERMISSIONS.VIEW_INVOICES] },
      { label: "Purchases & Expenses", href: "/reports#purchases", permissions: [PERMISSIONS.VIEW_BILLS] },
      { label: "Inventory", href: "/reports#inventory", permissions: [PERMISSIONS.VIEW_INVENTORY] },
      { label: "GST & Tax", href: "/reports#tax", permissions: [PERMISSIONS.VIEW_RETURNS] },
      { label: "Accounting", href: "/reports#accounting", permissions: [PERMISSIONS.VIEW_TRANSACTIONS] },
    ],
  },
  {
    label: "Automation & Integrations",
    icon: "automation",
    items: [
      { label: "Internal Rules", href: "/automation", permissions: [PERMISSIONS.VIEW_AUTOMATION] },
      {
        label: "Integrations",
        href: "/automation/integrations",
        permissions: [PERMISSIONS.VIEW_AUTOMATION],
        blocked: NO_CONNECT,
      },
      {
        label: "Activity & Failures",
        href: "/automation/executions",
        permissions: [PERMISSIONS.VIEW_AUTOMATION_HISTORY],
      },
    ],
  },
  {
    label: "Helpdesk",
    icon: "helpdesk",
    items: [
      { label: "Create Ticket", href: "/helpdesk/new", permissions: [], blocked: NO_HELPDESK },
      { label: "My Tickets", href: "/helpdesk", permissions: [], blocked: NO_HELPDESK },
      { label: "Replies", href: "/helpdesk/replies", permissions: [], blocked: NO_HELPDESK },
    ],
  },
  {
    label: "Settings",
    href: "/settings",
    icon: "settings",
    items: [
      { label: "Organization & Financial Year", href: "/settings", permissions: [] },
      { label: "Users & Permissions", href: "/settings/members", permissions: [] },
      { label: "Accounting Setup", href: "/accounting/accounts", permissions: [PERMISSIONS.VIEW_ACCOUNTING] },
      { label: "Manual Journals", href: "/accounting/journals", permissions: [PERMISSIONS.VIEW_TRANSACTIONS] },
      { label: "Item Units", href: "/items/units", permissions: [PERMISSIONS.VIEW_ITEMS] },
      { label: "Documents", href: "/documents", permissions: [PERMISSIONS.VIEW_DOCUMENTS] },
      { label: "AI Usage", href: "/ai/usage", permissions: [PERMISSIONS.VIEW_AI_USAGE] },
      {
        label: "Invoice Templates & Numbering",
        href: "/settings/invoice-templates",
        permissions: [PERMISSIONS.MANAGE_ORGANIZATION],
        blocked: "No numbering or template API — accounts.NumberSequence has no endpoint and templates do not exist.",
      },
      {
        label: "Tax Settings",
        href: "/tax/rates",
        permissions: [PERMISSIONS.VIEW_TAX_RATES],
        // BACKEND CONTRACT BLOCKER: tax/api/ contains only __init__.py.
        blocked: "No tax REST API — tax/api has no views or urls.",
      },
      {
        label: "Audit Trail",
        href: "/accounting/audit",
        permissions: [PERMISSIONS.MANAGE_ORGANIZATION],
        // BACKEND CONTRACT BLOCKER: backend/audit serves only ONE document's
        // history (audit/history/, shown as "History" on document pages). There
        // is no organization-wide log endpoint (spec §88).
        blocked: "No audit REST API for the organization-wide log — only per-document history (audit/history/).",
      },
      {
        label: "e-Invoices",
        href: "/tax/e-invoices",
        permissions: [PERMISSIONS.GENERATE_EINVOICE],
        blocked: "No compliance REST API — compliance/api has no views or urls.",
      },
      {
        label: "e-Way Bills",
        href: "/tax/e-way-bills",
        permissions: [PERMISSIONS.GENERATE_EWAYBILL],
        blocked: "No compliance REST API — compliance/api has no views or urls.",
      },
      { label: "Plan, Billing & Usage", href: "/settings/plan", permissions: [], blocked: NO_SUBSCRIPTION },
    ],
  },
];

/** Permissions that make a section's own page reachable. */
const SECTION_PERMISSIONS: Record<string, Permission[]> = {
  "/dashboard": [PERMISSIONS.VIEW_REPORTS],
  "/sales": [PERMISSIONS.VIEW_INVOICES],
  "/purchases": [PERMISSIONS.VIEW_BILLS],
  "/reports": [PERMISSIONS.VIEW_REPORTS],
  "/automation": [PERMISSIONS.VIEW_AUTOMATION],
  // Every role can reach Settings; what is INSIDE it is gated per section.
  "/settings": [],
};

export interface ResolvedSection {
  label: string;
  icon: NavIcon;
  /** The section's own page, when this role may open it. */
  href?: string;
  items: NavItem[];
}

function allowed(role: Role | null | undefined, permissions: Permission[]): boolean {
  // An empty list is "every member" — but never a session with no role (fail closed).
  if (!role) return false;
  return permissions.length === 0 || roleHasAny(role, permissions);
}

/**
 * Filters the navigation down to what this role can reach, dropping blocked
 * routes, optional modules the organization turned off, and any section left
 * with nothing in it.
 */
export function navigationForRole(
  role: Role | null | undefined,
  modules: Partial<Record<OptionalModule, boolean>> = {},
): ResolvedSection[] {
  const sections: ResolvedSection[] = [];

  for (const section of NAVIGATION) {
    const items = (section.items ?? []).filter(
      (item) =>
        !item.blocked && allowed(role, item.permissions) && (!item.module || modules[item.module] !== false),
    );
    const href =
      section.href && allowed(role, SECTION_PERMISSIONS[section.href] ?? []) ? section.href : undefined;
    if (items.length === 0 && !href) continue;
    sections.push({ label: section.label, icon: section.icon, href, items });
  }

  return sections;
}

/** Every route hidden because its API does not exist yet. */
export function blockedRoutes(): Array<{ href: string; label: string; reason: string }> {
  return NAVIGATION.flatMap((section) =>
    (section.items ?? [])
      .filter((item): item is NavItem & { blocked: string } => Boolean(item.blocked))
      .map((item) => ({ href: item.href, label: item.label, reason: item.blocked })),
  );
}

/**
 * Longest-prefix match for highlighting the active entry. Prefix rather than
 * equality so a detail page keeps its list's entry lit. A `#fragment` entry
 * (a group of the report centre) is never "the current page".
 */
export function isActiveHref(pathname: string, href: string): boolean {
  if (href.includes("#")) return false;
  if (pathname === href) return true;
  return pathname.startsWith(`${href}/`);
}

/**
 * The single entry to light up for this path: the LONGEST matching href, so
 * /sales/invoices lights "Invoices" and not also the "Sales" overview, and
 * /settings/members lights "Users & Permissions" and not "Organization".
 */
export function activeHref(pathname: string, sections: ResolvedSection[]): string | null {
  let best: string | null = null;
  for (const href of sections.flatMap((section) => [
    ...(section.href ? [section.href] : []),
    ...section.items.map((item) => item.href),
  ])) {
    if (isActiveHref(pathname, href) && (best === null || href.length > best.length)) best = href;
  }
  return best;
}

import type { Organization } from "@/types/api/accounts";

/**
 * Optional document workflows (backend accounts.services.OPTIONAL_MODULES).
 * Turned off, a module is hidden from navigation and its "new" actions are
 * removed; existing documents stay reachable and can still be completed — the
 * backend refuses only NEW ones (`module_disabled`).
 */
export const OPTIONAL_MODULES = {
  sales_orders: { flag: "sales_orders_enabled", label: "Sales orders", href: "/sales/orders" },
  delivery_challans: { flag: "delivery_challans_enabled", label: "Delivery challans", href: "/sales/deliveries" },
  purchase_orders: { flag: "purchase_orders_enabled", label: "Purchase orders", href: "/purchases/orders" },
  goods_receipts: { flag: "goods_receipts_enabled", label: "Goods receipts", href: "/purchases/goods-receipts" },
} as const;

export type OptionalModule = keyof typeof OPTIONAL_MODULES;
export type ModuleFlag = (typeof OPTIONAL_MODULES)[OptionalModule]["flag"];

/** Missing flags (an older API response) count as ON, the backend default. */
export function moduleEnabled(organization: Partial<Pick<Organization, ModuleFlag>>, module: OptionalModule): boolean {
  return organization[OPTIONAL_MODULES[module].flag] !== false;
}

export function enabledModules(organization: Partial<Pick<Organization, ModuleFlag>>): Record<OptionalModule, boolean> {
  return {
    sales_orders: moduleEnabled(organization, "sales_orders"),
    delivery_challans: moduleEnabled(organization, "delivery_challans"),
    purchase_orders: moduleEnabled(organization, "purchase_orders"),
    goods_receipts: moduleEnabled(organization, "goods_receipts"),
  };
}

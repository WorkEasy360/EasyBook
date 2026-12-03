import type { DecimalString } from "@/lib/api/types";
import type { VendorPaymentAllocationInput } from "@/types/api/purchases";

/**
 * Vendor payment allocation rows are keyed by bill id, or by
 * `openingBalanceKey(id)` for a vendor opening balance — one record holds both
 * kinds of payable (purchases/services/payments.py :: record_vendor_payment).
 */
const OPENING_BALANCE_PREFIX = "ob:";

export function openingBalanceKey(openingBalanceId: string): string {
  return `${OPENING_BALANCE_PREFIX}${openingBalanceId}`;
}

/** One allocation row in the API's shape: exactly one of bill_id / opening_balance_id. */
export function allocationInput(key: string, amount: DecimalString): VendorPaymentAllocationInput {
  return key.startsWith(OPENING_BALANCE_PREFIX)
    ? { opening_balance_id: key.slice(OPENING_BALANCE_PREFIX.length), amount }
    : { bill_id: key, amount };
}

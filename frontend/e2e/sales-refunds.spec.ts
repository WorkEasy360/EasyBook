import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { expectHeading, pickOption, signIn } from "./helpers";

/**
 * Critical E2E — refund a customer's overpayment.
 *
 * The overpaid invoice is set up for THIS run through the BFF; the refund
 * itself goes through the UI from the payment page, and the assertions are the
 * credit the SERVER then reports as still held.
 */

const BASE = process.env.E2E_BASE_URL ?? "http://127.0.0.1:3000";

async function bff<T>(request: APIRequestContext, method: "GET" | "POST", path: string, data?: unknown): Promise<T> {
  const response = await request.fetch(`/api/bff/${path}`, {
    method,
    headers: { Origin: BASE, "Idempotency-Key": randomUUID() },
    ...(data === undefined ? {} : { data }),
  });
  expect(response.ok(), `${method} ${path} → ${response.status()} ${await response.text()}`).toBe(true);
  return (await response.json()) as T;
}

interface Page<T> {
  results: T[];
}

test("refunds part of an overpayment and the payment's remaining credit drops", async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);

  const [customers, items, assets, liabilities] = await Promise.all([
    bff<Page<{ id: string; display_name: string }>>(page.request, "GET", "sales/customers/?is_active=true&page_size=200"),
    bff<Page<{ id: string; sku: string }>>(page.request, "GET", "items/?is_active=true&page_size=200"),
    bff<Page<{ id: string; code: string }>>(page.request, "GET", "accounting/accounts/?account_type=asset&page_size=200"),
    bff<Page<{ id: string; code: string }>>(page.request, "GET", "accounting/accounts/?account_type=liability&page_size=200"),
  ]);
  const customer = customers.results.find((row) => row.display_name.includes("Customer"));
  const service = items.results.find((row) => row.sku === "SVC-CONS");
  const receivable = assets.results.find((row) => row.code === "1100");
  const bank = assets.results.find((row) => row.code === "1000");
  const credits = liabilities.results[0];
  expect(customer && service && receivable && bank && credits, "dev tenant fixtures").toBeTruthy();

  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const draft = await bff<{ id: string }>(page.request, "POST", "sales/invoices/", {
    customer_id: customer!.id,
    invoice_date: today,
    due_date: today,
    receivable_account_id: receivable!.id,
    reference: "sales-refunds e2e",
    lines: [{ item_id: service!.id, quantity: "1", unit_price: "500", tax_rate: "0" }],
  });
  await bff(page.request, "POST", `sales/invoices/${draft.id}/post/`, {});
  // Pays 700 against a 500 invoice: 200 is held as customer credit.
  const payment = await bff<{ id: string; payment_number: string }>(page.request, "POST", "sales/payments/", {
    customer_id: customer!.id,
    payment_date: today,
    amount: "700",
    destination_account_id: bank!.id,
    unapplied_credit_account_id: credits!.id,
    allocations: [{ invoice_id: draft.id, amount: "500" }],
  });

  await page.goto(`/sales/payments/${payment.id}`);
  await expectHeading(page, payment.payment_number);
  await page.getByRole("link", { name: "Refund credit" }).click();

  await page.waitForURL(/\/sales\/refunds\/new\?payment=.+/);
  await expectHeading(page, `Refund ${payment.payment_number}`);
  // Prefilled with the server-reported credit still held.
  await expect(page.getByLabel("Amount refunded")).toHaveValue(/^200(\.00)?$/, { timeout: 60_000 });
  await page.getByLabel("Amount refunded").fill("150");
  await pickOption(page, "Paid from", /^1000/);
  await page.getByRole("button", { name: "Record refund" }).click();

  await page.waitForURL(/\/sales\/refunds\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await expectHeading(page, /^RF-\d+$/);
  await expect(page.getByRole("link", { name: `Payment ${payment.payment_number}` })).toBeVisible();
  const refundNumber = (await page.getByRole("heading", { level: 1 }).textContent())?.trim() ?? "";

  // The payment now holds 50 and lists the refund.
  await page.goto(`/sales/payments/${payment.id}`);
  await expectHeading(page, payment.payment_number);
  await expect(page.getByText("Still held after refunds:")).toContainText("₹50.00");
  await expect(page.getByRole("link", { name: refundNumber })).toBeVisible();
});

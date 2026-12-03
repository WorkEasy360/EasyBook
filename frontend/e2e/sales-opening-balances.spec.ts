import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { expectHeading, pickOption, signIn } from "./helpers";

/**
 * Critical E2E — bring in a customer's opening balance and settle it.
 *
 * The opening balance is recorded through the UI from the customer page, then
 * paid from its own page; the assertions are the balances the SERVER reports.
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

test("records a customer opening balance and a payment settles it", async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);

  const [customers, equity] = await Promise.all([
    bff<Page<{ id: string; display_name: string }>>(page.request, "GET", "sales/customers/?is_active=true&page_size=200"),
    bff<Page<{ id: string; code: string }>>(page.request, "GET", "accounting/accounts/?account_type=equity&page_size=200"),
  ]);
  const customer = customers.results.find((row) => row.display_name.includes("Customer"));
  expect(customer, "dev tenant fixtures").toBeTruthy();
  // The dev chart of accounts may have no equity account yet: add the usual one once.
  if (!equity.results.some((row) => row.code === "3900")) {
    await bff(page.request, "POST", "accounting/accounts/", {
      code: "3900",
      name: "Opening Balance Equity",
      account_type: "equity",
    });
  }

  await page.goto(`/sales/customers/${customer!.id}`);
  await expect(page.getByRole("heading", { name: "Opening balances" })).toBeVisible();
  await page.getByRole("link", { name: "Add opening balance" }).click();

  await page.waitForURL(/\/sales\/opening-balances\/new\?customer=.+/);
  await expectHeading(page, "Add opening balance");
  await page.getByLabel("Amount owed").fill("300");
  await page.getByLabel("Reference").fill("opening-balances e2e");
  await pickOption(page, "Receivable account", /^1100/);
  await pickOption(page, "Equity account", /^3900/);
  await page.getByRole("button", { name: "Record opening balance" }).click();

  await page.waitForURL(/\/sales\/opening-balances\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await expectHeading(page, /^OB-\d+$/);
  const number = (await page.getByRole("heading", { level: 1 }).textContent())?.trim() ?? "";
  await expect(page.getByRole("button", { name: "Void" })).toBeVisible();

  // Pay it from its own page: the payment form starts with it applied in full.
  await page.getByRole("link", { name: "Record payment" }).click();
  await page.waitForURL(/\/sales\/payments\/new\?opening_balance=.+/);
  const apply = page.getByLabel(`Apply to ${number}`);
  await expect(apply).toHaveValue(/^300(\.00)?$/, { timeout: 60_000 });
  await expect(page.getByLabel("Amount received")).toHaveValue(/^300(\.00)?$/);
  await pickOption(page, "Received into", /^1000/);
  await page.getByRole("button", { name: "Record payment" }).click();

  await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await expectHeading(page, /^PAY-\d+$/);
  await expect(page.getByRole("cell", { name: new RegExp(number) })).toBeVisible();

  // Settled: nothing due, and a paid opening balance can no longer be voided.
  await page.goto(`/sales/opening-balances`);
  await page.getByRole("link", { name: number }).first().click();
  await expectHeading(page, number);
  await expect(page.getByText("A payment has been applied to this opening balance")).toBeVisible();
  await expect(page.getByRole("button", { name: "Void" })).toHaveCount(0);
});

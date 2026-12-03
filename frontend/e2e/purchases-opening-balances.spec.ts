import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { expectHeading, pickOption, signIn, uniqueSuffix } from "./helpers";

/**
 * Critical E2E — bring in what the organization owed a vendor and pay part of it.
 *
 * A fresh vendor is created through the UI so the payment screen lists only
 * this run's opening balance. The opening balance is recorded from the vendor
 * page, then part-paid from its own page; the assertions are the balances the
 * SERVER reports, ending with the vendor statement.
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

test("records a vendor opening balance and a part payment reduces its balance due", async ({ page }) => {
  test.setTimeout(300_000);
  await signIn(page);

  // The dev chart of accounts may have no equity account yet: add the usual one once.
  const equity = await bff<Page<{ id: string; code: string }>>(
    page.request,
    "GET",
    "accounting/accounts/?account_type=equity&page_size=200",
  );
  if (!equity.results.some((row) => row.code === "3900")) {
    await bff(page.request, "POST", "accounting/accounts/", {
      code: "3900",
      name: "Opening Balance Equity",
      account_type: "equity",
    });
  }

  // --- a fresh vendor ---------------------------------------------------------
  const suffix = uniqueSuffix();
  const vendorName = `VOB E2E Vendor ${suffix}`;
  await page.goto("/purchases/vendors/new");
  await expectHeading(page, "New vendor");
  await page.getByLabel("Display name").fill(vendorName);
  await page.getByLabel("Vendor code").fill(`VOBE2E${suffix}`);
  await pickOption(page, "Default payable account", "Accounts Payable");
  await page.getByRole("button", { name: "Create vendor" }).click();
  await page.waitForURL(/\/purchases\/vendors\/[0-9a-f-]{36}$/);
  await expectHeading(page, vendorName);
  const vendorUrl = page.url();

  // --- record the opening balance from the vendor page ------------------------
  await expect(page.getByRole("heading", { name: "Opening balances" })).toBeVisible();
  await page.getByRole("link", { name: "Add opening balance" }).click();

  await page.waitForURL(/\/purchases\/opening-balances\/new\?vendor=.+/);
  await expectHeading(page, "Add opening balance");
  await page.getByLabel("Amount owed").fill("300");
  await page.getByLabel("Reference").fill("vendor opening balances e2e");
  await pickOption(page, "Payable account", "Accounts Payable");
  await pickOption(page, "Equity account", /^3900/);
  await page.getByRole("button", { name: "Record opening balance" }).click();

  await page.waitForURL(/\/purchases\/opening-balances\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await expectHeading(page, /^VOB-\d+$/);
  const number = (await page.getByRole("heading", { level: 1 }).textContent())?.trim() ?? "";
  const openingUrl = page.url();
  await expect(page.getByRole("button", { name: "Void" })).toBeVisible();

  // The audit trail the server recorded on creation.
  const history = page.getByRole("list", { name: "History" });
  await expect(history.getByText("Created", { exact: true })).toBeVisible();
  await expect(history.getByText(`Number: ${number}`)).toBeVisible();

  // --- it is listed, under the vendor and on the list -------------------------
  await page.goto(vendorUrl);
  await expect(page.getByRole("table", { name: `Opening balances for ${vendorName}` })).toContainText(number);
  await page.goto("/purchases/opening-balances");
  await expectHeading(page, "Vendor opening balances");
  await expect(page.getByRole("link", { name: number }).first()).toBeVisible();

  // --- pay part of it from its own page ---------------------------------------
  await page.goto(openingUrl);
  await expectHeading(page, number);
  await page.getByRole("link", { name: "Record payment" }).click();
  await page.waitForURL(/\/purchases\/payments\/new\?opening_balance=.+/);
  await expectHeading(page, "Record vendor payment");

  // The opening balance arrives pre-applied at its full balance; pay part of it instead.
  const apply = page.getByLabel(`Apply to ${number}`);
  await expect(apply).toHaveValue(/^300(\.00)?$/, { timeout: 60_000 });
  await expect(page.getByLabel("Amount paid")).toHaveValue(/^300(\.00)?$/);
  await page.getByLabel("Amount paid").fill("120");
  await apply.fill("120");
  await pickOption(page, "Paid from", "Bank - HDFC");
  await page.getByRole("button", { name: "Record payment" }).click();

  await page.waitForURL(/\/purchases\/payments\/[0-9a-f-]{36}$/, { timeout: 60_000 });
  await expectHeading(page, /^VPAY-\d+$/);
  await expect(page.getByRole("link", { name: number })).toBeVisible();

  // --- the server's balance due, and a paid opening balance can no longer be voided
  await page.goto(openingUrl);
  await expectHeading(page, number);
  // 300.00 − 120.00, as the serializer derives it from the allocation.
  await expect(page.getByRole("main").getByText("₹180.00").filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("A payment has been applied to this opening balance")).toBeVisible();
  await expect(page.getByRole("button", { name: "Void" })).toHaveCount(0);

  // --- the vendor statement: carried in 300, paid 120, 180 still owed ---------
  await page.goto(vendorUrl);
  await page.getByRole("link", { name: "Statement", exact: true }).click();
  await page.waitForURL(/\/purchases\/vendors\/[0-9a-f-]{36}\/statement$/);
  await expectHeading(page, `Statement — ${vendorName}`);
  const statement = page.getByRole("table");
  await expect(statement.getByRole("link", { name: number })).toBeVisible();
  await expect(statement.getByRole("link", { name: /^VPAY-\d+$/ })).toBeVisible();
  await expect(statement.getByRole("row", { name: /Balance owed/ })).toContainText("₹180.00");
});
